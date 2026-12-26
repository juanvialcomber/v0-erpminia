import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import contract from '../qa/playwright/critical-access.cjs';

const origin = 'https://example.invalid';
const { modules, checkCriticalAccess, checkPrivatePage } = contract;
const reply = (status, location) => ({status:()=>status, headers:()=>({location})});

test('critical QA enumerates actual routes, preserves return query and forbids redirect following', async () => {
  const calls = [];
  const request = { get: async (url, options) => {
    assert.equal(options.maxRedirects,0);
    const address = new URL(url);
    assert.equal(address.origin,origin);
    const path = address.pathname+address.search;
    calls.push(path);
    if (path === '/auth/register') return reply(307,'/auth/login?registration=admin_only');
    if (path.startsWith('/api/')) return reply(401);
    return reply(307,'/auth/login?redirect='+encodeURIComponent(path));
  }};
  await checkCriticalAccess(request,origin);
  assert.equal(calls.length,14);
  assert.equal(new Set(calls).size,14);
  assert.deepEqual(modules.map(m=>m[0]),['PRODUCTION','WAREHOUSE','PURCHASES','ADMIN','INTELLIGENCE','KPI']);
  assert(calls.includes('/dashboard/bodega?status=negative'));
});

test('critical QA fails on exposed private API, missing redirect and a lost warehouse filter', async () => {
  const request = { get: async url => {
    const address = new URL(url);
    if (address.pathname === '/auth/register') return reply(307,'/auth/login?registration=admin_only');
    if (address.pathname === '/api/procurement/overview') return reply(200);
    if (address.pathname.startsWith('/api/')) return reply(401);
    return reply(307,'/auth/login?redirect='+encodeURIComponent(address.pathname+address.search));
  }};
  await assert.rejects(checkCriticalAccess(request,origin),/PURCHASES_API_NOT_DENIED/);
  assert.throws(()=>checkPrivatePage(307,undefined,origin,'/dashboard/bodega','WAREHOUSE'),/MISSING_REDIRECT/);
  assert.throws(()=>checkPrivatePage(307,'/auth/login?redirect=%2Fdashboard%2Fbodega',origin,'/dashboard/bodega?status=negative','WAREHOUSE'),/RETURN_PATH/);
  assert.throws(()=>checkPrivatePage(307,'https://other.invalid/auth/login',origin,'/dashboard/bodega','WAREHOUSE'),/REDIRECT_ORIGIN/);
});

test('built candidate and public browser checks are mandatory in existing CI without new runners', () => {
  for (const name of ['production-release-gate','motil-nightly-quality']) {
    const workflow = readFileSync(new URL('../.github/workflows/'+name+'.yml',import.meta.url),'utf8');
    assert.match(workflow,/pnpm build[\s\S]+node qa\/playwright\/critical-auth\.cjs[\s\S]+node qa\/playwright\/smoke\.cjs/);
    assert.doesNotMatch(workflow,/continue-on-error:/);
  }
  const script = readFileSync(new URL('../qa/playwright/critical-auth.cjs',import.meta.url),'utf8');
  assert.match(script,/const origin = 'http:\/\/127\.0\.0\.1:3100'/);
  assert.match(script,/if \(url\.origin !== origin\) return route\.abort\(\)/);
  assert.match(script,/\['GET','HEAD'\]\.includes\(request\.method\(\)\) \? route\.continue\(\) : route\.abort\(\)/);
});
