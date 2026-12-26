import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as closurePreviewIsolation from '../lib/maintenance/closure-preview-isolation.mjs';

const path = '/api/cron/bodega-transfer-document-review-selective';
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
  const { proxy } = compile('proxy.ts', {
    'next/server': { NextResponse },
    '@supabase/supabase-js': { createClient() { throw new Error('Unexpected admin lookup'); } },
    '@supabase/ssr': { createServerClient: () => ({ auth: { async getUser() { sessionChecks++; return { data: { user: null } }; } } }) },
    '@/lib/auth/signed-session': { verifyCustomSession: async () => null },
    '@/lib/maintenance/viewer-mode': { resolveMaintenanceViewerMode: () => 'general' },
    '@/lib/maintenance/closure-preview-isolation.mjs': closurePreviewIsolation,
    '@/lib/i18n/dictionaries': { LOCALE_COOKIE: 'locale', LOCALE_HEADER: 'x-locale' },
  }, { VERCEL_ENV: 'production' });
  assert.equal((await proxy(request(path, secret))).status, 200);
  assert.equal(sessionChecks, 0);
  assert.equal((await proxy(request(path + '/untrusted', secret))).status, 401);
  assert.equal((await proxy(request('/api/bodega/historical-transfers', secret))).status, 401);
  assert.equal((await proxy(request('/api/cron/unknown', secret))).status, 401);
});

function handler(env, result = { processed: 0, failed: 0, error: null }) {
  let dbCalls = 0, selectiveCalls = 0;
  const db = Object.freeze({});
  const { GET } = compile('app' + path + '/route.ts', {
    'next/server': { NextResponse },
    '@/lib/supabase-server': { getSupabaseServerClient() { dbCalls++; return db; } },
    '@/lib/bodega/historical-transfer-selective.mjs': { async runTransferV2Selective(client, start) {
      assert.equal(Number.isFinite(start), true);
      assert.equal(client, db); selectiveCalls++; return result;
    } },
  }, env);
  return { GET, dbCalls: () => dbCalls, selectiveCalls: () => selectiveCalls };
}

test('dedicated endpoint rejects unauthenticated, short-secret and preview requests before any database access', async () => {
  const prod = handler({ CRON_SECRET: secret, VERCEL_ENV: 'production' });
  for (const token of [undefined, 'wrong']) assert.equal((await prod.GET(request(path, token))).status, 401);
  assert.equal(prod.dbCalls(), 0);
  const short = handler({ CRON_SECRET: 'short', VERCEL_ENV: 'production' });
  assert.equal((await short.GET(request(path, 'short'))).status, 401);
  assert.equal(short.dbCalls(), 0);
  const preview = handler({ CRON_SECRET: secret, VERCEL_ENV: 'preview' });
  assert.equal((await preview.GET(request(path, secret))).status, 403);
  assert.equal(preview.dbCalls(), 0);
});

test('only the exact supported GET invokes the isolated selective worker once', async () => {
  const prod = handler({ CRON_SECRET: secret, VERCEL_ENV: 'production' });
  assert.equal((await prod.GET(request(path + '?mode=v1', secret))).status, 400);
  assert.equal((await prod.GET({ ...request(path, secret), method: 'POST' })).status, 405);
  assert.equal(prod.dbCalls(), 0);
  const result = await prod.GET(request(path, secret));
  assert.equal(result.status, 200);
  assert.equal(result.body.selective.processed, 0);
  assert.equal(result.body.readOnlyEvidence, true);
  assert.equal(result.body.stockChanged, false);
  assert.equal(prod.dbCalls(), 1);
  assert.equal(prod.selectiveCalls(), 1);
  assert.equal('v2' in result.body, false);
  const failure = handler({ CRON_SECRET: secret, VERCEL_ENV: 'production' }, { processed: 0, failed: 0, error: 'selective_deployment_mismatch' });
  assert.equal((await failure.GET(request(path, secret))).status, 503);
});
