import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { technicalCloseState, RECONCILIATION_EVENTS } from '../lib/maintenance/technical-close-reconciliation.mjs';

function compile(path, mocks) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(code, { exports, require: id => mocks[id] ?? {}, process });
  return exports;
}
const { GET } = compile('app/api/maintenance/technical-close-reconciliation-queue/route.ts', {
  'next/server': { NextResponse: { json: (body, opts) => ({ body, status: opts?.status ?? 200 }) } },
  '@/lib/api/organization-context': {
    getOrganizationContext: async () => ({ ok: true, userId: 'u1', organizationId: 'org1', supabase: globalThis.__mockDb }),
  },
  '@/lib/maintenance/technical-close-reconciliation.mjs': { technicalCloseState, RECONCILIATION_EVENTS },
});

function makeDb({ reviewer = true, closeEvents = [] } = {}) {
  return {
    from(table) {
      const result = () => {
        if (table === 'user_roles') return Promise.resolve({ data: reviewer ? [{ user_id: 'u1' }] : [], error: null });
        if (table === 'people') return Promise.resolve({ data: reviewer ? [{ id: 'p1' }] : [], error: null });
        if (table === 'work_order_events') return Promise.resolve({ data: closeEvents, error: null });
        return Promise.resolve({ data: [], error: null });
      };
      const chain = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        gt: () => chain,
        order: () => chain,
        limit: () => result(),
        then: (resolve) => result().then(resolve),
      };
      return chain;
    },
  };
}

test('reconciliation queue requires active person and jefe_mantencion role before reading OT data', async () => {
  globalThis.__mockDb = makeDb({ reviewer: false });
  const denied = await GET({});
  assert.equal(denied.status, 403);
});

test('reconciliation queue returns empty MOTIL-native summary for reviewer with no technical closes', async () => {
  globalThis.__mockDb = makeDb({ reviewer: true });
  const res = await GET({});
  assert.equal(res.status, 200);
  assert.equal(res.body.canReview, true);
  assert.deepEqual(JSON.parse(JSON.stringify(res.body.summary)), { pending: 0, readyToFinalize: 0 });
});

test('reconciliation UI and routes contain no Laudus cost import into snapshots and nav exposes queue', () => {
  const route = readFileSync('app/api/maintenance/technical-close-reconciliation-queue/route.ts', 'utf8');
  assert.doesNotMatch(route, /laudus/i);
  const comp = readFileSync('components/maintenance/technical-close-reconciliation.tsx', 'utf8');
  assert.match(comp, /assign_cost_center/);
  assert.match(comp, /mark_meter_unavailable/);
  assert.match(comp, /Laudus son contraste contable externo/);
  const search = readFileSync('components/layout/global-search.tsx', 'utf8');
  assert.match(search, /\/dashboard\/mantenimiento\/conciliacion/);
  assert.match(search, /\/dashboard\/mantenimiento\/ordenes-trabajo\/imputacion/);
});
