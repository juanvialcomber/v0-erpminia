import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync('lib/production/minas-mail-intake.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
runInNewContext(compiled, { exports, require: name => name === './extraction-statistics' ? { extractionFileLimit: 4*1024*1024 } : require(name), process, Buffer });
const { classifyMinasAttachment, pataguaSender, numberedAttachments, minasMailPath, canReuseMinasManifest, minasMailConfig, runMinasMailIntake } = exports;
const org = '00000000-0000-4000-8000-000000000001';
const hash = 'a'.repeat(64);

test('Minas mail accepts original filenames and preserves other attachment indexes', () => {
  assert.equal(classifyMinasAttachment('ESTADÍSTICAS DE PRODUCCIÓN 8 DE DICIEMBRE 2026.xlsx'),'production');
  assert.equal(classifyMinasAttachment('Nueva stock al 8 de diciembre 2026.xlsx'),'production_stock');
  assert.equal(classifyMinasAttachment('Reporte_Diario.xlsx'),null);
  assert.equal(classifyMinasAttachment('Nueva stock al 8 de diciembre 2026.xlsm'),null);
  const parts = numberedAttachments({parts:[{filename:'programa.pdf',body:{size:10}},{parts:[{filename:'stock.xlsx',body:{size:20}}]}]});
  assert.equal(parts[1].index,1);
});

test('Minas mail requires an exact domain and aligned provider authentication', () => {
  const from = {name:'From',value:'Equipo de Minas <fuente@lapatagua.cl>'};
  assert.equal(pataguaSender([from]).verified,false);
  assert.equal(pataguaSender([from,{name:'Authentication-Results',value:'mx.google.com; dkim=pass; dmarc=pass (p=reject) header.from=lapatagua.cl'}]).verified,true);
  assert.equal(pataguaSender([from,{name:'Authentication-Results',value:'mx.google.com; dmarc=pass header.from=lapatagua.cl.evil.test'}]).verified,false);
  assert.equal(pataguaSender([{name:'From',value:'fuente@lapatagua.cl.evil.test'}]),null);
  assert.equal(pataguaSender([from,from]),null);
});
test('Minas mail binds exact message attachment, bytes and tenant storage path', () => {
  const part = {partId:'1',filename:'stock.xlsx',body:{size:20,attachmentId:'a'}};
  const row = {filename:'stock.xlsx',source_size_bytes:20,source_sha256:hash,source_profile:{gmail_part_id:'1',gmail_attachment_id:'a'}};
  assert.equal(canReuseMinasManifest(row,part),true);
  assert.equal(canReuseMinasManifest(row,{...part,partId:'2'}),false);
  assert.equal(canReuseMinasManifest(row,{...part,body:{size:21,attachmentId:'a'}}),false);
  assert.equal(canReuseMinasManifest({...row,source_profile:{}},part),false);
  assert.equal(minasMailPath(org,hash),'gmail-minas/'+org+'/'+hash+'.xlsx');
  assert.throws(()=>minasMailPath('../other',hash),/invalid_source_identity/);
  assert.throws(()=>minasMailPath(org,'../other'),/invalid_source_identity/);
});
test('Minas mail fails closed without mailbox configuration and in nonproduction', async () => {
  assert.equal(minasMailConfig({}),null);
  const previous = process.env.VERCEL_ENV;
  try {
    process.env.VERCEL_ENV='preview';
    const report = await runMinasMailIntake(null);
    assert.equal(report.status,'disabled_nonproduction');
  } finally { if(previous===undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV=previous; }
});
test('existing extraction endpoint revalidates prepared bytes and preserves human import guard', () => {
  const route = readFileSync('app/api/produccion/import/extraction/route.ts','utf8');
  assert.match(route,/requireModuleAccess\(request, MODULE_KEYS.PROD_OPERACIONES, true\)/);
  assert.match(route,/readPreparedMinasMail\(context.supabase, context.organizationId, manifestId\)/);
  assert.match(route,/parsed.sha256 !== mail.row.source_sha256/);
  assert.match(route,/p_actor: context.userId/);
  assert.match(route,/import_production_extraction_statistics/);
  assert.match(route,/markPreparedMinasMailImported/);
});
