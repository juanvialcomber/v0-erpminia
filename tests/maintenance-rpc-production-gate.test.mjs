import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as atomicApi from '../lib/maintenance/atomic-close-api.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const org = uuid(1), otId = uuid(2), actor = uuid(3), person = uuid(4), planId = uuid(5), scheduleId = uuid(6);

function compileTs(path, mocks) {
  const exports = {};
  const source = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(source, {
    exports,
    require: (id) => {
      if (id in mocks) return mocks[id];
      if (id.endsWith('atomic-close-api.mjs')) return mocks.atomicApi || atomicApi;
      return {};
    },
    process, console, Date, Number, String, Object, Array, JSON, Promise, Error, RegExp,
  });
  return exports;
}

async function withEnv(env, fn) {
  const prev = process.env.VERCEL_ENV;
  if (env === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = env;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prev;
  }
}

const jsonResponse = (body, opts) => ({ body, status: opts?.status ?? 200 });
const jsonRequest = (payload) => ({ json: async () => payload });

function fluidsFixture() {
  const rpcCalls = [];
  const supabase = {
    async rpc(name, args) {
      rpcCalls.push([name, args]);
      return { data: { data: { id: uuid(20) } }, error: null };
    },
  };
  const { POST } = compileTs('app/api/maintenance/work-orders/[id]/fluids/route.ts', {
    'next/server': { NextResponse: { json: jsonResponse } },
    '@/lib/maintenance/atomic-close-api.mjs': { ...atomicApi, atomicClosePreviewAllowed: () => false },
    '@/lib/api/organization-context': { getOrganizationContext: async () => ({ ok: true, organizationId: org, userId: actor, role: 'tecnico', supabase }) },
    '@/lib/maintenance/work-order-scope': { requireOperationalMaintenanceWorkOrder: async () => ({ ok: true }) },
    '@/lib/maintenance/work-order-execution-access': { requireAssignedMaintenanceExecution: async () => ({ ok: true, personId: person }) },
  });
  const post = () => POST(jsonRequest({ quantity_liters: 1.5, fluid_name: 'Aceite' }), { params: Promise.resolve({ id: otId }) });
  return { post, rpcCalls };
}

test('fluids POST runs in production without preview flag and stays closed on unverified preview', async () => {
  await withEnv('production', async () => {
    const f = fluidsFixture();
    const res = await f.post();
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(f.rpcCalls.length, 1);
    assert.equal(f.rpcCalls[0][0], 'motil_record_fluid_usage_v2');
  });
  await withEnv('preview', async () => {
    const f = fluidsFixture();
    const res = await f.post();
    assert.equal(res.status, 503);
    assert.equal(f.rpcCalls.length, 0);
  });
});

function offlineNotesFixture() {
  const rpcCalls = [];
  const supabase = {
    async rpc(name) {
      rpcCalls.push(name);
      if (name === 'motil_offline_note_preview_ready_v1') return { data: true, error: null };
      return { data: { ok: true, eventId: 77 }, error: null };
    },
  };
  const { POST } = compileTs('app/api/maintenance/work-orders/[id]/offline-notes/route.ts', {
    'next/server': { NextResponse: { json: jsonResponse } },
    '@/lib/maintenance/atomic-close-api.mjs': { ...atomicApi, atomicClosePreviewAllowed: () => false },
    '@/lib/api/organization-context': { getOrganizationContext: async () => ({ ok: true, organizationId: org, userId: actor, role: 'tecnico', supabase }) },
    '@/lib/api/module-access': { MODULE_KEYS: { MANT_OPERACIONES: 'mant_operaciones' }, getModuleAccessLevel: async () => 'SR' },
    '@/lib/maintenance/work-order-execution-access': {
      canBypassAssignedMaintenanceExecution: () => false,
      requireAssignedMaintenanceExecution: async () => ({ ok: true, personId: person }),
    },
    '@/lib/maintenance/work-order-scope': { requireOperationalMaintenanceWorkOrder: async () => ({ ok: true }) },
  });
  const post = () => POST(jsonRequest({ operationId: uuid(9), notes: 'nota offline', capturedAt: new Date().toISOString() }), { params: Promise.resolve({ id: otId }) });
  return { post, rpcCalls };
}

test('offline-notes POST runs in production and verifies ready RPC', async () => {
  await withEnv('production', async () => {
    const f = offlineNotesFixture();
    const res = await f.post();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(f.rpcCalls, ['motil_offline_note_preview_ready_v1', 'motil_append_offline_note_preview_v1']);
  });
  await withEnv('preview', async () => {
    const f = offlineNotesFixture();
    const res = await f.post();
    assert.equal(res.status, 503);
    assert.equal(f.rpcCalls.length, 0);
  });
});

test('standard plan authoring/apply and preventive generation helpers run in production without preview flag', async () => {
  await withEnv('production', async () => {
    const rpcCalls = [];
    const supabase = {
      async rpc(name, args) {
        rpcCalls.push([name, args]);
        if (name.endsWith('_ready_v1')) return { data: true, error: null };
        if (name === 'motil_apply_standard_plan_preview_v1') return { data: { createdRequirements: 2 }, error: null };
        if (name === 'motil_generate_preventive_preview_v1') {
          return { data: { workOrderId: otId, existing: false, planApplied: false, createdRequirements: 0 }, error: null };
        }
        if (name === 'motil_set_preventive_schedule_enabled_preview_v2') {
          return { data: { ok: true, enabled: args.p_enabled }, error: null };
        }
        return { data: planId, error: null };
      },
    };
    const authoring = compileTs('lib/maintenance/standard-plan-authoring-preview.ts', {
      './atomic-close-api.mjs': { ...atomicApi, atomicClosePreviewAllowed: () => false },
    });
    const id = await authoring.standardPlanAuthoringRpc(supabase, 'motil_create_standard_plan_preview_v1', { p_org: org });
    assert.equal(id, planId);

    const applyPlan = compileTs('lib/maintenance/apply-standard-job-plan.ts', {
      './atomic-close-api.mjs': { ...atomicApi, atomicClosePreviewAllowed: () => false },
    });
    const applied = await applyPlan.applyStandardJobPlanToWorkOrder({ supabase, organizationId: org, userId: actor, planId, workOrderId: otId });
    assert.equal(applied.createdRequirements, 2);

    const preventive = compileTs('lib/maintenance/generate-preventive-preview.ts', {
      'next/server': { NextResponse: { json: jsonResponse } },
      '@/lib/maintenance/atomic-close-api.mjs': { ...atomicApi, atomicClosePreviewAllowed: () => false },
    });
    const context = { organizationId: org, userId: actor, supabase };
    const gen = await preventive.generatePreventivePreview(context, scheduleId, person, false, 201);
    assert.equal(gen.status, 201, JSON.stringify(gen.body));
    const toggle = await preventive.administerPreventiveSchedulePreview(context, 'toggle', { p_schedule: scheduleId, p_expected: true, p_enabled: false });
    assert.equal(toggle.status, 200, JSON.stringify(toggle.body));

    const names = rpcCalls.map(([n]) => n);
    assert.ok(names.includes('motil_create_standard_plan_preview_v1'));
    assert.ok(names.includes('motil_apply_standard_plan_preview_v1'));
    assert.ok(names.includes('motil_generate_preventive_preview_v1'));
    assert.ok(names.includes('motil_set_preventive_schedule_enabled_preview_v2'));
  });
});

test('all production-enabled maintenance routes keep preview isolation guard for non-production', () => {
  const files = [
    'app/api/maintenance/work-order-runtime-evidence/route.ts',
    'app/api/maintenance/work-orders/[id]/offline-notes/route.ts',
    'app/api/maintenance/work-orders/[id]/waste/route.ts',
    'app/api/maintenance/work-orders/[id]/switch/route.ts',
    'app/api/maintenance/work-orders/[id]/fluids/closure/route.ts',
    'app/api/maintenance/work-orders/[id]/fluids/route.ts',
    'app/api/maintenance/work-orders/[id]/standard-plan/route.ts',
    'app/api/maintenance/work-orders/[id]/execution/route.ts',
    'app/api/field/work-orders/route.ts',
    'lib/maintenance/apply-standard-job-plan.ts',
    'lib/maintenance/standard-plan-authoring-preview.ts',
  ];
  for (const file of files) {
    const src = read(file);
    assert.ok(
      src.includes("process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)"),
      `${file} must allow production and guard non-production`,
    );
  }
  const planning = read('app/api/planning/maintenance/route.ts');
  assert.ok(planning.includes("process.env.VERCEL_ENV === 'production' || atomicClosePreviewAllowed(process.env)"));
  assert.equal((planning.match(/process\.env\.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed\(process\.env\)/g) || []).length, 2);
});

test('maintenance writers production migrations create 40 service-role-only functions without triggers', () => {
  const sql = [
    'supabase/migrations/20261229134500_maintenance_field_fluid_waste_writers_production.sql',
    'supabase/migrations/20261229134600_maintenance_execution_support_part_writers_production.sql',
    'supabase/migrations/20261229134700_maintenance_standard_plan_writers_production.sql',
    'supabase/migrations/20261229134800_maintenance_planning_preventive_writers_production.sql',
  ].map(read).join('\n');
  const created = [...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1]);
  assert.equal(new Set(created).size, 40);
  assert.ok(!/CREATE\s+(OR\s+REPLACE\s+)?TRIGGER\b/i.test(sql), 'migration must not create triggers');
  assert.ok(!/\bALTER TABLE\b/i.test(sql), 'migration must not alter live tables');
  for (const name of new Set(created)) {
    assert.ok(sql.includes(`public.${name}(`), `${name} present`);
  }
  const revokeBlock = sql.match(/REVOKE ALL ON FUNCTION[^;]+;/g).join(' ');
  const grantBlock = sql.match(/GRANT EXECUTE ON FUNCTION[^;]+;/g).join(' ');
  for (const name of new Set(created)) {
    assert.ok(revokeBlock.includes(`public.${name}(`), `${name} revoked from public roles`);
    assert.ok(grantBlock.includes(`public.${name}(`), `${name} granted`);
  }
  assert.ok(!/GRANT EXECUTE ON FUNCTION[^;]+\sTO (anon|authenticated|PUBLIC)\b/i.test(sql));
});
