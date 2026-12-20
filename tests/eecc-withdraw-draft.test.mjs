import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const load = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const history = load('supabase/migrations/20261012231000_eecc_document_versions.sql');
const migration = load('supabase/migrations/20261217220000_eecc_portal_withdraw_draft_document.sql');

test('draft withdrawal preserves version history and cannot detach submitted, replaced, reviewed, or unrelated documents', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.eecc(id uuid primary key, organization_id uuid, is_active boolean, rut text);
      create table public.carpetas_arranque(id uuid primary key, organization_id uuid, empresa_rut text,
        status text, submitted_at timestamptz, compliance_period date);
      create table public.eecc_portal_accounts(eecc_id uuid primary key, revision uuid,
        folder_id uuid, rut text, enabled boolean);
      create table public.carpeta_documentos(id uuid primary key, carpeta_id uuid,
        slot_index integer, file_name text, file_path text, file_size_bytes bigint,
        uploaded_by uuid, uploaded_at timestamptz, updated_at timestamptz,
        l1_status text, l1_observaciones text, l1_reviewed_by uuid, l1_reviewed_at timestamptz,
        l2_status text, l2_observaciones text, l2_reviewed_by uuid, l2_reviewed_at timestamptz);
      grant select, update on all tables in schema public to service_role;
    `);
    await db.exec(history);
    await db.exec(migration);
    const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
    const [org, company, folder, revision, doc] = [1,2,3,4,5].map(id);
    await db.query('insert into public.eecc values ($1,$2,true,$3)', [company,org,'12.345.678-5']);
    await db.query(`insert into public.carpetas_arranque
      values ($1,$2,$3,'pendiente',null,date_trunc('month',timezone('America/Santiago',now()))::date)`, [folder,org,'12.345.678-5']);
    await db.query('insert into public.eecc_portal_accounts values ($1,$2,$3,$4,true)', [company,revision,folder,'123456785']);
    await db.query(`insert into public.carpeta_documentos (id,carpeta_id,slot_index,file_name,file_path,file_size_bytes,uploaded_at)
      values ($1,$2,1,'borrador.pdf','fixture/draft.pdf',100,now())`, [doc,folder]);
    const fn = 'select public.eecc_portal_withdraw_draft_document($1,$2,$3,$4,$5,$6,$7) as withdrawn';
    const valid = [org,company,revision,'123456785',folder,1,'fixture/draft.pdf'];
    const status = (value) => db.query('update public.carpetas_arranque set status=$1 where id=$2', [value,folder]);
    const withdraw = async (args = valid) => (await db.query(fn,args)).rows[0].withdrawn;
    await db.exec('set role authenticated');
    await assert.rejects(() => db.query(fn,valid), {code:'42501'});
    await db.exec('reset role');
    await db.exec('set role service_role');
    assert.equal(await withdraw([id(42),...valid.slice(1)]),false);
    assert.equal(await withdraw([org,company,id(42),...valid.slice(3)]),false);
    assert.equal(await withdraw([...valid.slice(0,4),id(42),...valid.slice(5)]),false);
    assert.equal(await withdraw([...valid.slice(0,6),'fixture/stale.pdf']),false);
    await db.query("update public.carpeta_documentos set l1_status='cumple' where id=$1",[doc]);
    assert.equal(await withdraw(),false);
    await db.query('update public.carpeta_documentos set l1_status=null, uploaded_by=$1 where id=$2',[id(42),doc]);
    assert.equal(await withdraw(),false);
    await db.query('update public.carpeta_documentos set uploaded_by=null where id=$1',[doc]);
    await db.query("update public.carpetas_arranque set compliance_period=(compliance_period - interval '1 month')::date where id=$1",[folder]);
    assert.equal(await withdraw(),false);
    await db.query("update public.carpetas_arranque set compliance_period=(compliance_period + interval '1 month')::date where id=$1",[folder]);
    await status('en_revision_l1');
    assert.equal(await withdraw(),false);
    await status('rechazado');
    assert.equal(await withdraw(),false);
    await status('pendiente');
    await db.query('update public.carpetas_arranque set submitted_at=now() where id=$1',[folder]);
    assert.equal(await withdraw(),false);
    await db.query('update public.carpetas_arranque set submitted_at=null where id=$1',[folder]);
    assert.equal(await withdraw(),true);
    assert.equal(await withdraw(),false);
    await assert.rejects(() => status('en_revision_l1'), /EECC_DRAFT_NO_DOCUMENT/);
    await db.exec('reset role');
    assert.deepEqual((await db.query('select slot_index,file_name,file_path,file_size_bytes,uploaded_at from public.carpeta_documentos')).rows,
      [{slot_index:1,file_name:null,file_path:null,file_size_bytes:null,uploaded_at:null}]);
    assert.deepEqual((await db.query('select file_name,file_path from public.carpeta_documento_versiones')).rows,
      [{file_name:'borrador.pdf',file_path:'fixture/draft.pdf'}]);
  } finally {
    await db.close();
  }
});

test('portal limits the action to the current draft with a confirmation and refresh', () => {
  const ui = load('components/subcontratistas/subcontractor-portal.tsx');
  const api = load('app/api/portal/subcontratistas/carpeta/[id]/withdraw-doc/route.ts');
  assert.match(ui,/isDraft=\{status === 'pendiente' && !submittedAt\}/);
  assert.match(ui,/canWithdraw = isDraft && canUpload && doc\.can_withdraw/);
  assert.match(ui,/AlertDialogTitle>¿Retirar este archivo\?/);
  assert.match(ui,/await onUploaded\(\)/);
  assert.match(api,/resolvePortalSession\(supabase, session\.user\)/);
  assert.match(api,/access\.carpeta\?\.id !== carpetaId/);
  assert.match(api,/p_revision: session\.user\.account_revision/);
  assert.doesNotMatch(api,/storage.*remove|notifications/);
});

test('both submit routes recognize the atomic last-file guard and review still targets the same file', () => {
  for (const prefix of ['app/api/carpeta-arranque', 'app/api/portal/subcontratistas/carpeta']) {
    assert.match(load(prefix + '/[id]/submit/route.ts'), /EECC_DRAFT_NO_DOCUMENT/);
  }
  assert.match(load('app/api/carpeta-arranque/[id]/review/route.ts'), /\.eq\('file_path', validSlots\.get\(r\.slot_index\)!\.file_path!\)/);
});
