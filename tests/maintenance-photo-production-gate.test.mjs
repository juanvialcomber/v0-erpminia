import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';
import * as atomicApi from '../lib/maintenance/atomic-close-api.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const org = uuid(1), otId = uuid(2), actor = uuid(3), person = uuid(4), evId = uuid(5);
const storagePath = `${org}/${otId}/${evId}.jpg`;

function compileTs(path, mocks) {
  const exports = {};
  const source = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(source, {
    exports,
    require: (id) => mocks[id] ?? {},
    process, File, FormData, Uint8Array, crypto: globalThis.crypto,
  });
  return exports;
}

function routeFixture() {
  const rpcCalls = [];
  const chain = (table) => {
    const builder = {
      select() { return builder; },
      eq() { return builder; },
      order() { return builder; },
      limit() { return builder; },
      async maybeSingle() {
        if (table === 'maintenance_work_orders') return { data: { id: otId, status: 'in_progress' }, error: null };
        return { data: null, error: null };
      },
      then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); },
    };
    return builder;
  };
  const supabase = {
    from: (table) => chain(table),
    storage: {
      from: () => ({
        async createSignedUploadUrl() { return { data: { token: 'tok-1', signedUrl: 'https://storage.example/signed' }, error: null }; },
        async list() { return { data: [{ name: `${evId}.jpg`, metadata: { size: 1234, mimetype: 'image/jpeg' } }], error: null }; },
        async upload() { return { data: { path: storagePath }, error: null }; },
      }),
    },
    async rpc(name, args) {
      rpcCalls.push([name, args]);
      if (name === 'motil_commit_work_order_photo_v2') {
        return { data: { evidence: { id: args.p_evidence_id, storage_path: args.p_storage_path }, duplicate: false }, error: null };
      }
      return { data: null, error: { message: 'unexpected rpc ' + name } };
    },
  };

  const { POST } = compileTs('app/api/maintenance/work-orders/[id]/evidence/route.ts', {
    'next/server': { NextResponse: { json: (body, opts) => ({ body, status: opts?.status ?? 200 }) } },
    '@/lib/maintenance/atomic-close-api.mjs': { ...atomicApi, atomicClosePreviewAllowed: () => false },
    '@/lib/api/organization-context': {
      getOrganizationContext: async () => ({ ok: true, organizationId: org, userId: actor, authUserId: actor, role: 'tecnico', userName: 'Mecánico', supabase }),
    },
    '@/lib/api/module-access': { MODULE_KEYS: { MANT_OPERACIONES: 'mant_operaciones' }, getModuleAccessLevel: async () => 'SR' },
    '@/lib/maintenance/work-order-execution-access': {
      canBypassAssignedMaintenanceExecution: () => false,
      requireAssignedMaintenanceExecution: async () => ({ ok: true, personId: person }),
    },
    '@/lib/maintenance/work-order-close-delegation': { canSignTechnicianCloseHandoff: async () => false },
    '@/lib/maintenance/work-order-scope': { requireOperationalMaintenanceWorkOrder: async () => ({ ok: true }) },
  });

  const post = (payload, contentType = 'application/json') => POST(
    {
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? contentType : null) },
      json: async () => payload,
      formData: async () => {
        const fd = new FormData();
        fd.append('file', new File([new Uint8Array(1234)], 'foto.jpg', { type: 'image/jpeg' }));
        fd.append('notes', 'foto de cierre');
        return fd;
      },
    },
    { params: Promise.resolve({ id: otId }) },
  );

  return { post, rpcCalls };
}

test('production evidence POST runs with atomicClosePreviewAllowed=false (signed prepare, complete and fallback)', async () => {
  const originalEnv = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'production';
  try {
    const f = routeFixture();
    const prepare = await f.post({ action: 'create_upload', fileName: 'foto.jpg', mimeType: 'image/jpeg', sizeBytes: 1234, evidenceId: evId });
    assert.equal(prepare.status, 200);

    const complete = await f.post({ action: 'complete_upload', evidenceId: evId, storagePath, fileName: 'foto.jpg', mimeType: 'image/jpeg', sizeBytes: 1234 });
    assert.equal(complete.status, 201, JSON.stringify(complete.body));
    assert.equal(f.rpcCalls[0][0], 'motil_commit_work_order_photo_v2');
    assert.equal(f.rpcCalls[0][1].p_upload_path, 'signed_direct');

    const fallback = await f.post(null, 'multipart/form-data; boundary=x');
    assert.equal(fallback.status, 201, JSON.stringify(fallback.body));
    assert.equal(f.rpcCalls[1][1].p_upload_path, 'server_fallback');
  } finally {
    if (originalEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = originalEnv;
  }
});

test('non-production preview without verified isolation still returns 503 before RPC', async () => {
  const originalEnv = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'preview';
  try {
    const f = routeFixture();
    const res = await f.post({ action: 'create_upload', fileName: 'foto.jpg', mimeType: 'image/jpeg', sizeBytes: 1234, evidenceId: evId });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'CLOSE_PREVIEW_UNAVAILABLE');
    assert.equal(f.rpcCalls.length, 0);
  } finally {
    if (originalEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = originalEnv;
  }
});

test('production photo writer migration commits, deduplicates and enforces actor/OT/input rules in Postgres', async (t) => {
  const db = new PGlite();
  await t.after(() => db.close());
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    grant usage on schema public to service_role, authenticated, anon;
    create function public.current_application_user_id() returns uuid language sql as $$select nullif(current_setting('fixture.actor',true),'')::uuid$$;
    grant execute on function public.current_application_user_id() to service_role;
    create table public.profiles(id uuid primary key, organization_id uuid, status text, role text, cargo_id uuid);
    create table public.people(id uuid primary key, organization_id uuid, profile_id uuid, employment_status text);
    create table public.auth_profile_identity_links(auth_user_id uuid, profile_id uuid);
    create table public.role_matrix(cargo_id uuid, module_key text, access_level text);
    create table public.maintenance_work_orders(id uuid primary key, organization_id uuid, canonical_asset_id uuid, assigned_person_id uuid, created_by uuid, status text);
    create table public.work_order_evidence_files(
      id uuid primary key default gen_random_uuid(), organization_id uuid not null, work_order_id uuid not null,
      evidence_type text not null default 'photo', storage_bucket text not null default 'maintenance-work-order-evidence',
      storage_path text not null, file_name text not null, mime_type text not null, size_bytes bigint not null,
      notes text, captured_at timestamptz, created_by uuid, created_at timestamptz not null default now(),
      evidence_tag text not null default 'general');
    create unique index work_order_evidence_files_storage_unique on public.work_order_evidence_files(storage_bucket, storage_path);
    create table public.work_order_events(
      id bigint generated by default as identity primary key, organization_id uuid, work_order_id uuid,
      canonical_asset_id uuid, event_type text, event_at timestamptz default now(), actor_id uuid,
      source_table text, source_record_id text, summary text, payload jsonb);
    grant select, insert, update on all tables in schema public to service_role;
  `);
  await db.exec(read('supabase/migrations/20261229113500_production_work_order_photo_writer.sql'));

  const otherUser = uuid(6), otherPerson = uuid(7), supCargo = uuid(8), supUser = uuid(9), supPerson = uuid(10);
  const closedOt = uuid(11), histOt = uuid(12), edOt = uuid(13);
  await db.query(`insert into profiles(id,organization_id,status,role,cargo_id) values
    ($1,$2,'active','tecnico',null), ($3,$2,'active','tecnico',null), ($4,$2,'active','jefe_mantencion',$5)`,
    [actor, org, otherUser, supUser, supCargo]);
  await db.query(`insert into people(id,organization_id,profile_id,employment_status) values
    ($1,$2,$3,'active'), ($4,$2,$5,'active'), ($6,$2,$7,'active')`, [person, org, actor, otherPerson, otherUser, supPerson, supUser]);
  await db.query(`insert into role_matrix(cargo_id,module_key,access_level) values ($1,'mant_operaciones','ED')`, [supCargo]);
  await db.query(`insert into maintenance_work_orders(id,organization_id,assigned_person_id,created_by,status) values
    ($1,$2,$3,$4,'in_progress'), ($5,$2,$3,$4,'completed'), ($7,$2,$3,null,'open'), ($8,$2,$6,$4,'in_progress')`,
    [otId, org, person, actor, closedOt, otherPerson, histOt, edOt]);

  const rpc = async (actorId, evidenceId, ot, overrides = {}) => {
    await db.query(`select set_config('fixture.actor',$1,false)`, [actorId]);
    await db.exec('set role service_role');
    try {
      const p = {
        p_org: org, p_ot: ot, p_evidence_id: evidenceId,
        p_storage_path: `${org}/${ot}/${evidenceId}.jpg`, p_file_name: 'foto.jpg',
        p_mime_type: 'image/jpeg', p_size_bytes: 1234, p_notes: null, p_captured_at: null,
        p_upload_path: 'signed_direct', ...overrides,
      };
      return (await db.query(
        'select public.motil_commit_work_order_photo_v2($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r',
        [p.p_org, p.p_ot, p.p_evidence_id, p.p_storage_path, p.p_file_name, p.p_mime_type, p.p_size_bytes, p.p_notes, p.p_captured_at, p.p_upload_path],
      )).rows[0].r;
    } finally {
      await db.exec('reset role');
    }
  };
  const fails = async (fn, code) => {
    let err;
    try { await fn(); } catch (e) { err = e; }
    assert.ok(err, 'expected rejection');
    assert.equal(err.code, code, `${code} expected, got ${err.code}: ${err.message}`);
  };

  const first = await rpc(actor, evId, otId);
  assert.equal(first.duplicate, false);
  assert.equal(first.evidence.id, evId);
  const retry = await rpc(actor, evId, otId);
  assert.equal(retry.duplicate, true);
  assert.equal((await db.query('select count(*)::int n from work_order_evidence_files')).rows[0].n, 1);
  const events = (await db.query('select event_type, source_table, source_record_id from work_order_events')).rows;
  assert.deepEqual(events, [{ event_type: 'execution_evidence_added', source_table: 'public.work_order_evidence_files', source_record_id: evId }]);

  await fails(() => rpc(actor, evId, otId, { p_notes: 'nota distinta' }), '55000');
  await fails(() => rpc(otherUser, uuid(20), otId), '42501');
  await fails(() => rpc(actor, uuid(21), closedOt), '55000');
  await fails(() => rpc(actor, uuid(22), histOt), '42501');
  await fails(() => rpc(actor, uuid(23), otId, { p_mime_type: 'image/png' }), '22023');
  await fails(() => rpc(actor, uuid(24), otId, { p_storage_path: 'wrong/path.jpg' }), '22023');

  const edId = uuid(25);
  const edRes = await rpc(supUser, edId, edOt, { p_file_name: 'sup.png', p_mime_type: 'image/png', p_storage_path: `${org}/${edOt}/${edId}.png` });
  assert.equal(edRes.duplicate, false);

  await db.exec('set role authenticated');
  await assert.rejects(
    db.query('select public.motil_commit_work_order_photo_v2($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [org, otId, uuid(26), storagePath, 'foto.jpg', 'image/jpeg', 1, null, null, 'signed_direct']),
    (e) => e.code === '42501',
  );
  await db.exec('reset role');
});
