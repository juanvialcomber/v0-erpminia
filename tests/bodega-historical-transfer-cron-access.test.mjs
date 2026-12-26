import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as closurePreviewIsolation from '../lib/maintenance/closure-preview-isolation.mjs';

const path = '/api/cron/bodega-transfer-document-review';
const secret = 'test-only-transfer-cron-secret-2026';
const response = (status, body) => ({ status, body, headers: new Headers(), cookies: { get() {}, set() {} } });
const NextResponse = { next: () => response(200), json: (body, options = {}) => response(options.status ?? 200, body) };
function compile(file, modules, env = {}) {
  const module = { exports: {} };
  const js = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(js, { module, exports: module.exports, require(name) {
    if (!(name in modules)) throw new Error('Unexpected import: ' + name);
    return modules[name];
  }, process: { env }, Headers, URL, Date, console });
  return module.exports;
}
const request = (pathname, token) => ({
  nextUrl: new URL('https://example.test' + pathname),
  url: 'https://example.test' + pathname,
  method: 'GET',
  headers: new Headers(token ? { authorization: 'Bearer ' + token } : {}),
  cookies: { get() {} },
});

test('exact document cron reaches bearer-protected handler without a browser session', async () => {
  let sessionChecks = 0;
  const imports = {
    'next/server': { NextResponse },
    '@supabase/supabase-js': { createClient() { throw new Error('Unexpected admin lookup'); } },
    '@supabase/ssr': { createServerClient: () => ({ auth: { async getUser() { sessionChecks++; return { data: { user: null } }; } } }) },
    '@/lib/maintenance/closure-preview-isolation.mjs': closurePreviewIsolation,
    '@/lib/auth/signed-session': { verifyCustomSession: async () => null },
    '@/lib/maintenance/viewer-mode': { resolveMaintenanceViewerMode: () => 'general' },
    '@/lib/i18n/dictionaries': { LOCALE_COOKIE: 'locale', LOCALE_HEADER: 'x-locale' },
  };
  const { proxy } = compile('proxy.ts', imports);
  assert.equal((await proxy(request(path, secret))).status, 200);
  assert.equal(sessionChecks, 0);
  assert.equal((await proxy(request(path + '/untrusted', secret))).status, 401);
  assert.equal((await proxy(request('/api/bodega/historical-transfers', secret))).status, 401);
  assert.equal((await proxy(request('/api/cron/unknown', secret))).status, 401);
  const isolated=compile('proxy.ts',imports,{VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'fix/preventive-close-semantics'});
  assert.equal((await isolated.proxy(request(path,secret))).status,503);
});

function handler(env) {
  let dbCalls = 0;
  const chain = {
    update() { return this; }, select() { return this; }, eq() { return this; },
    lt() { return this; }, or() { return this; }, order() { return this; }, limit() { return this; },
    async maybeSingle() { return { data: null, error: null }; },
  };
  const { GET } = compile('app' + path + '/route.ts', {
    'next/server': { NextResponse },
    'node:crypto': {},
    '@/lib/supabase-server': { getSupabaseServerClient() { dbCalls++; return { from(table) { assert.equal(table, 'bodega_transfer_document_review_stage'); return chain; } }; } },
    '@/lib/bodega/historical-transfer-review.mjs': { PARSER_VERSION: 'transfer-review-v1' },
    '@/lib/bodega/historical-transfer-xlsx.mjs': {},
    '@/lib/bodega/historical-transfer-sample-v2.mjs': {runTransferV2Sample: async()=>({processed:0,failed:0,error:null})},
    '@/lib/bodega/historical-transfer-recovery.mjs': {RECOVERY_RAW_LIMIT:1500000,runTransferRecovery:async()=>({processed:0,failed:0,error:null})},
  }, env);
  return { GET, dbCalls: () => dbCalls };
}

test('missing or incorrect credential and undersized secret cannot access stage', async () => {
  const h = handler({ CRON_SECRET: secret, VERCEL_ENV: 'production' });
  for (const token of [undefined, 'wrong']) assert.equal((await h.GET(request(path, token))).status, 401);
  assert.equal(h.dbCalls(), 0);
  const short = handler({ CRON_SECRET: 'short', VERCEL_ENV: 'production' });
  assert.equal((await short.GET(request(path, 'short'))).status, 401);
  assert.equal(short.dbCalls(), 0);
});

test('valid bearer is still production-only and can read the authorized stage', async () => {
  const preview = handler({ CRON_SECRET: secret, VERCEL_ENV: 'preview' });
  assert.equal((await preview.GET(request(path, secret))).status, 403);
  assert.equal(preview.dbCalls(), 0);
  const prod = handler({ CRON_SECRET: secret, VERCEL_ENV: 'production' });
  const result = await prod.GET(request(path, secret));
  assert.equal(result.status, 200);
  assert.equal(result.body.processed, 0);
  assert.equal(result.body.stockChanged, false);
  assert.equal(prod.dbCalls(), 1);
});
