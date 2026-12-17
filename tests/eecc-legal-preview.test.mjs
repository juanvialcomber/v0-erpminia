import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const route = read('app/api/carpeta-arranque/[id]/download/route.ts');

test('preview rejects a changed version, missing permission, or unsupported document before reading Storage', async () => {
  let legal = 'ED', name = 'prueba.pdf', reads = 0;
  const mod = {};
  const url = 'https://storage.example.invalid/doc';
  const mocks = {
    'next/server': { NextResponse: Object.assign(Response, { redirect: () => new Response(null, { status: 307 }) }) },
    '@/lib/api/auth-session': { resolveAuthContext: async () => ({ organizationId: 'test', role: 'viewer', user: { id: 'test' } }) },
    '@/lib/api/module-access': { getModuleAccessLevel: async (_, _role, module) => module === 'legal' ? legal : 'SR',
      MODULE_KEYS: { LEGAL_EECC: 'legal', HSE_DOCUMENTACION: 'hse' } },
    '@/lib/api/lapatagua-eecc-portal': { LAPATAGUA_ORGANIZATION_ID: 'test' },
    '@/lib/supabase-server': { getSupabaseServerClient: () => ({
      from: (table) => ({
        select() { return this; }, eq() { return this; },
        async maybeSingle() { return { data: table === 'carpetas_arranque'
          ? { organization_id: 'test' } : { file_name: name, file_path: 'fixture/a', uploaded_at: 'v2' } }; },
      }),
      storage: { from: () => ({ createSignedUrl: async () => { reads++; return { data: { signedUrl: url } }; } }) },
    }) },
  };
  const js = ts.transpileModule(route, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(js, { exports: mod, require: (key) => { assert.ok(key in mocks); return mocks[key]; }, Headers,
    fetch: async (address) => { assert.equal(address, url); return new Response('%PDF-1.4', {status:200}); } });
  const request = (version) => mod.GET({ nextUrl: new URL(`https://motil.example/api?slot=1&preview=1&version=${version}`), headers: new Headers() }, { params: Promise.resolve({ id: 'fixture' }) });
  assert.equal((await request('v1')).status, 409);
  legal = 'SR'; assert.equal((await request('v2')).status, 403);
  legal = 'ED'; name = 'prueba.docx'; assert.equal((await request('v2')).status, 415);
  assert.equal(reads, 0);
  name = 'prueba.pdf';
  const response = await request('v2');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(await response.text(), '%PDF-1.4');
  assert.equal(reads, 1);
});

test('review keeps preview and decision together and sends only changed versions', () => {
  const ui = read('components/prevention/carpeta-arranque-list.tsx');
  const viewer = read('components/prevention/eecc-pdf-preview.tsx');
  const reviewer = read('app/api/carpeta-arranque/[id]/review/route.ts');
  assert.match(ui, /<EeccPdfPreview/);
  assert.match(ui, /expected_file_path: d\.file_path/);
  assert.match(ui, /dirty\.includes\(r\.slot_index\)/);
  assert.match(ui, /Observación obligatoria/);
  assert.match(reviewer, /expected_file_path !== validSlots\.get/);
  assert.match(viewer, /\/vendor\/eecc-pdf\/pdf\.worker-/);
  assert.match(viewer, /annotationMode: 0/);
  assert.doesNotMatch(ui, /<iframe/);
  assert.doesNotMatch(viewer, /https?:\/\//);
});
