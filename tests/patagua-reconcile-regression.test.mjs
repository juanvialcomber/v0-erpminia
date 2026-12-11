import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const route = readFileSync(new URL('../app/api/cron/patagua-reconcile/route.ts', import.meta.url), 'utf8');

test('Patagua freshness converts milliseconds to hours, rounded to tenths', () => {
  assert.match(route, /\(now - Date\.parse\(date\)\) \/ 3600000 \* 10/);
  assert.doesNotMatch(route, /\(now - Date\.parse\(date\)\) \/ 360000\)/);
  const ageHours = (now, then) => Math.round((now - then) / 3600000 * 10) / 10;
  assert.equal(ageHours(Date.parse('2026-11-15T12:00:00Z'), Date.parse('2026-11-15T06:00:00Z')), 6);
  assert.equal(ageHours(Date.parse('2026-11-15T12:00:00Z'), Date.parse('2026-11-13T23:00:00Z')), 37);
});

test('Patagua reconciliation requires a server-side cron secret and does not promote canonical data', () => {
  assert.match(route, /process\.env\.CRON_SECRET/);
  assert.match(route, /status: 401/);
  const proxy=readFileSync(new URL('../proxy.ts',import.meta.url),'utf8');
  const allowlist=proxy.slice(proxy.indexOf('const PUBLIC_API_ROUTES'),proxy.indexOf('const DASHBOARD_ROUTE_MODULES'));
  assert.match(allowlist, /['"]\/api\/cron\/patagua-reconcile['"]/);
  assert.ok(route.indexOf("request.headers.get('authorization')")<route.indexOf('const db = greenDb()'));
  assert.ok(route.indexOf("process.env.VERCEL_ENV !== 'production'")<route.indexOf('const db = greenDb()'));
  assert.match(route, /history_checked_at/);
  assert.match(route, /publicHistoryState/);
  assert.doesNotMatch(route, /syncGreenApiGroupHistory|greenRequest\(/);
  assert.match(route, /p_organization_id:org,p_asset_id:null/);
  assert.match(route, /cross_source/);
  assert.match(route, /runMinasMailIntake\(db\)/);
  assert.match(route, /does not promote canonical operational records/);
});
