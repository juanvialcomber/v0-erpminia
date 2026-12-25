import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';

async function harness({ allowed = true, org = 'org-a', actualOrg = 'org-a', editable = true, document = null, bytes = Buffer.from('original') } = {}) {
  const require = createRequire(import.meta.url);
  const ts = require('typescript');
  const code = await readFile('app/api/project-control/canonical-workbooks/route.ts', 'utf8');
  const compiled = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const calls = [];
  const response = (body, options = {}) => ({ body, status: options.status ?? 200, headers: options.headers ?? {} });
  const chain = {};
  for (const method of ['from','select','eq','contains','order']) chain[method] = (...args) => { calls.push([method,...args]); return chain; };
  chain.limit = async () => ({ data: [], error: null });
  chain.maybeSingle = async () => ({ data: document, error: null });
  chain.rpc = async (...args) => { calls.push(['rpc',...args]); return { data: args[0] === 'budget_workbook_read_access_v1' ? allowed && org === actualOrg : { can_edit: editable }, error: null }; };
  chain.storage = { from: () => ({ download: async () => ({ data: new Blob([bytes]), error: null }) }) };
  const modules = {
    'next/server': { NextResponse: { json: response } },
    'node:crypto': { createHash, randomUUID },
    '@/lib/api/module-access': { MODULE_KEYS: { FIN_FINANZAS: 'fin_finanzas' }, requireModuleAccess: async () => ({ authorized: allowed, organizationId: org, user: { id: 'user-a' }, response: response({}, { status: 403 }) }) },
    '@/lib/api/organization-context': { getOrganizationContext: async () => ({ ok: true, organizationId: actualOrg, userId: 'user-a', supabase: chain }) },
    '@/lib/project-control/budget-workbook-zip': { validateWorkbookZip: () => {} },
  };
  const exports = {};
  runInNewContext(compiled, { exports, require: name => { if (!Object.hasOwn(modules,name)) throw new Error(`Unexpected module ${name}`); return modules[name]; }, Uint8Array, Buffer, File, Blob, URLSearchParams });
  return { calls, get: id => exports.GET({ nextUrl: { searchParams: new URLSearchParams(id ? { id } : {}) } }), post: () => exports.POST({}) };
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
