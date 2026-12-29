import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { changeWorkOrderSupport, readWorkOrderSupport } from '../lib/maintenance/work-order-support.mjs';

const ids = Array.from({ length: 5 }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`);
const path = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('ordered supports remain distinct from the responsible and do not imply labor', () => {
  let roster = [];
  for (const [i, id] of ids.slice(1).entries()) {
    const result = changeWorkOrderSupport(roster, ids[0], 'add_support', id, `Persona ${i + 1}`);
    assert.equal(result.ok, true);
    roster = result.roster;
  }
  assert.deepEqual(roster.map((row) => row.person_id), ids.slice(1));
  assert.deepEqual(Object.keys(roster[0]), ['person_id', 'full_name']);
  assert.equal(changeWorkOrderSupport(roster, ids[0], 'add_support', ids[0], 'Responsable').ok, false);
  assert.deepEqual(changeWorkOrderSupport(roster, ids[0], 'add_support', ids[2], 'Persona 2'), { ok: true, changed: false, roster });
  assert.deepEqual(changeWorkOrderSupport(roster, ids[0], 'remove_support', ids[2]).roster.map((row) => row.person_id), [ids[1], ids[3], ids[4]]);
  assert.deepEqual(readWorkOrderSupport(null), []);
  assert.equal(changeWorkOrderSupport(roster, ids[0], 'add_support', 'not-an-id', 'Fake').ok, false);
});

test('closed-order report receives the same canonical equipment identity as the OT detail and prints numbered supports', () => {
  const detail = path('components/maintenance/work-order-detail.tsx');
  const report = path('components/maintenance/work-order-execution-panel.tsx');
  assert.match(detail, /<WorkOrderExecutionPanel[^\n]+equipmentLabel=\{formatAssetIdentity\(workOrder\.asset_name, workOrder\.asset_code\)[^\n]+readOnly/);
  const printed = report.slice(report.indexOf('id="work-order-final-report"'), report.indexOf('Costo real de la orden'));
  assert.match(printed, /aria-label="Equipo intervenido"[\s\S]*?\{equipmentLabel\}/);
  assert.match(printed, /Apoyo N.º \{index \+ 1\}: \{row\.full_name\}/);
  assert.match(printed, /aria-label="Apoyos de la orden"/);
});

test('writing a support requires existing execution permissions, same organization, active person and an open OT', () => {
  const route = path('app/api/maintenance/work-orders/[id]/execution/route.ts');
  const post = route.slice(route.indexOf('export async function POST'));
  const supports = post.slice(0, post.indexOf("if (body.action === 'install_part'"));
  assert.match(supports, /requireModuleAccess\(request, MODULE_KEYS\.MANT_OPERACIONES, true\)/);
  assert.match(supports, /motil_can_manage_work_order_support_v1/);
  const sql=path('supabase/migrations/20261229153000_work_order_support_and_hours_access_fix.sql');
  const checker=path('docs/production/sql/maintenance-plan-runtime-writers-v2.review.sql');
  const site=path('docs/production/sql/maintenance-workshop-scope-v2.review.sql');
  assert.match(supports,/motil_change_work_order_support_preview_v2/);
  assert.match(sql,/motil_can_manage_work_order_support_v1\(p_org,p_ot,a\)/);
  assert.match(checker,/w.status,\x27\x27\)\) NOT IN/);
  assert.match(site,/motil_lock_execution_writer_v1/);
  assert.match(sql,/organization_id=p_org AND id=p_person AND employment_status='active'/);
  assert.match(sql,/FOR UPDATE/);
  assert.match(sql,/SUPPORT_HAS_CANONICAL_LABOR/);
  assert.doesNotMatch(supports,/\.update\(|\.insert\(|add_work_order_labor|assigned_to_name:/);
});
