import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import * as budgetCostModel from '../lib/finance/budget-cost-control.mjs';

async function harness({ allowed = true, org = 'org-a', actualOrg = 'org-a', editable = true, document = null, documents = [], bytes = Buffer.from('original') } = {}) {
  const require = createRequire(import.meta.url);
  const ts = require('typescript');
  const code = await readFile('app/api/project-control/canonical-workbooks/route.ts', 'utf8');
  const compiled = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const calls = [];
  const response = (body, options = {}) => ({ body, status: options.status ?? 200, headers: options.headers ?? {} });
  const chain = {};
  for (const method of ['from','select','eq','contains','order']) chain[method] = (...args) => { calls.push([method,...args]); return chain; };
  chain.limit = async () => ({ data: documents, error: null });
  chain.maybeSingle = async () => ({ data: document, error: null });
  chain.rpc = async (...args) => { calls.push(['rpc',...args]); return { data: args[0] === 'budget_workbook_read_access_v1' ? allowed && org === actualOrg : { can_edit: editable }, error: null }; };
  chain.storage = { from: () => ({ download: async () => ({ data: new Blob([bytes]), error: null }) }) };
  const modules = {
    'next/server': { NextResponse: { json: response } },
    'node:crypto': { createHash, randomUUID },
    '@/lib/api/module-access': { MODULE_KEYS: { FIN_FINANZAS: 'fin_finanzas' }, requireModuleAccess: async () => ({ authorized: allowed, organizationId: org, user: { id: 'user-a' }, response: response({}, { status: 403 }) }) },
    '@/lib/api/organization-context': { getOrganizationContext: async () => ({ ok: true, organizationId: actualOrg, userId: 'user-a', supabase: chain }) },
    '@/lib/project-control/budget-workbook-zip': { validateWorkbookZip: () => {} },
    '@/lib/finance/budget-cost-control.mjs':budgetCostModel,
    '@/lib/production/engineering-plan-period.mjs':{currentChileDate:()=> '2026-12-28'},
    xlsx:require('xlsx'),
  };
  const exports = {};
  runInNewContext(compiled, { exports, require: name => { if (!Object.hasOwn(modules,name)) throw new Error(`Unexpected module ${name}`); return modules[name]; }, Uint8Array, Buffer, File, Blob, URLSearchParams });
  return { calls, get: id => exports.GET({ nextUrl: { searchParams: new URLSearchParams(id ? { id } : {}) } }), getSummary: () => exports.GET({nextUrl:{searchParams:new URLSearchParams({costControl:'1'})}}), post: () => exports.POST({}) };
}

test('denies access before querying data when permission or tenant does not match', async () => {
  for (const opts of [{ allowed: false }, { actualOrg: 'org-b' }]) {
    const h = await harness(opts);
    assert.equal((await h.get()).status, 403);
    assert.equal(h.calls.filter(c => c[0] === 'from').length, 0);
  }
});

test('requires budget workspace write permission before accepting uploads', async () => {
  const h = await harness({ editable: false });
  assert.equal((await h.post()).status, 403);
  assert.equal(h.calls.filter(c => c[0] === 'from').length, 0);
});

test('lists only finance documents for the authenticated organization', async () => {
  const h = await harness();
  const result = await h.get();
  assert.equal(result.status, 200);
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  for (const pair of [['organization_id','org-a'], ['area','finanzas'], ['storage_bucket','document-intake']]) assert.ok(h.calls.some(c => c[0] === 'eq' && c[1] === pair[0] && c[2] === pair[1]));
});

test('refuses to open bytes that do not match the registered source hash', async () => {
  const h = await harness({ document: { id: '1', file_size_bytes: 8, storage_path: 'private', sha256: '0'.repeat(64) } });
  assert.equal((await h.get('12345678-1234-1234-1234-123456789012')).status, 409);
});

test('summary obeys workbook read grant, never downloads without permission, and missing document is not zero',async()=>{
 const denied=await harness({allowed:false});assert.equal((await denied.getSummary()).status,403);assert.equal(denied.calls.filter(c=>c[0]==='from').length,0);
 const missing=await harness();const result=await missing.getSummary();assert.equal(result.status,200);assert.equal(result.body.control,null);
 const conflict=await harness({documents:[{created_at:'2026-12-21'},{created_at:'2026-12-21'}]});assert.equal((await conflict.getSummary()).status,409);
 const hashMismatch=await harness({documents:[{id:'doc',created_at:'2026-12-21',file_size_bytes:8,storage_path:'private',sha256:'0'.repeat(64)}]});assert.equal((await hashMismatch.getSummary()).status,409);
});

test('summary projects only verified monthly cost rows from hash-matched workbook bytes',async()=>{
 const require=createRequire(import.meta.url);const xlsx=require('xlsx');const wb=xlsx.utils.book_new();
 for(const [name,amount] of [['Ppto Original 2027',100],['Real 2027',90]]){
  const ws={'!ref':'B12:O207',B12:{t:'s',v:'Concepto'},C12:{t:'s',v:'Unidad'},B207:{t:'s',v:'Costo minas'},C207:{t:'s',v:'US$'},D207:{t:'n',v:amount}};
  budgetCostModel.budgetCostMonths.forEach((m,i)=>{ws['DEFGHIJKLMNO'[i]+'12']={t:'s',v:m.label};});
  xlsx.utils.book_append_sheet(wb,ws,name);
 }
 const bytes=xlsx.write(wb,{type:'buffer',bookType:'xlsx'});
 const h=await harness({bytes,documents:[{id:'doc',original_name:'control.xlsx',created_at:'2026-12-21',file_size_bytes:bytes.length,storage_path:'private',sha256:createHash('sha256').update(bytes).digest('hex')}]});
 const result=await h.getSummary();assert.equal(result.status,200);assert.equal(result.body.document.name,'control.xlsx');assert.equal(result.body.sheets,undefined);
 assert.equal(result.body.control.completeBudget,1);assert.equal(result.body.control.completeActual,0);
 assert.equal(result.body.control.rows[0].budget.amount,100);assert.equal(result.body.control.rows[0].actual,null);
 assert.equal(result.body.control.rows[0].gap,null);assert.ok(h.calls.some(c=>c[0]==='eq'&&c[1]==='organization_id'&&c[2]==='org-a'));
});
