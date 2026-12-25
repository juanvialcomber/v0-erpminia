import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl = new URL(
  '../supabase/migrations/20260829224500_harden_work_order_execution_lifecycle.sql',
  import.meta.url,
);
const closeRouteUrl = new URL('../app/api/maintenance/work-orders/[id]/close/route.ts', import.meta.url);
const timerRouteUrl = new URL('../app/api/maintenance/work-orders/[id]/timer/route.ts', import.meta.url);
const workOrderRouteUrl = new URL('../app/api/maintenance/work-orders/[id]/route.ts', import.meta.url);

test('database lifecycle guard requires canonical assignment for active and completed states', async () => {
  const sql = await readFile(migrationUrl, 'utf8');

  assert.match(sql, /before update of status on public\.maintenance_work_orders/i);
  assert.match(sql, /in \('in_progress', 'completed'\)[\s\S]*assigned_person_id is null/i);
  assert.match(sql, /lower\(coalesce\(new\.status, ''\)\) = 'closed'/i);
});

test('work timer refuses play or resume without canonical assignee', async () => {
  const sql = await readFile(migrationUrl, 'utf8');

  assert.match(sql, /p_action in \('play', 'resume'\)[\s\S]*v_wo\.assigned_person_id is null/i);
  assert.match(sql, /p_action in \('play', 'resume'\)[\s\S]*\('completed', 'closed', 'cancelled', 'canceled'\)/i);
});

test('timer mutation keeps mechanic execution scoped to the canonical assigned executor', async () => {
  const route = await readFile(timerRouteUrl, 'utf8');

  const postStart = route.indexOf('export async function POST');
  const getStart = route.indexOf('export async function GET');
  const postSection = route.slice(postStart, getStart);
  const getSection = route.slice(getStart);

  assert.match(postSection, /getModuleAccessLevel/);
  assert.match(postSection, /requireAssignedMaintenanceExecution/);
  assert.match(postSection, /accessLevel !== 'ED' \\|\\| context\.role === 'tecnico'/);
  assert.match(getSection, /requireAssignedMaintenanceExecution/);
});

test('atomic close endpoint reserves close to assigned executor or verified delegate and delegates terminal transition to canonical RPC', async () => {
  const route = await readFile(closeRouteUrl, 'utf8');

  assert.match(route, /requireAssignedMaintenanceExecution/);
  assert.match(route, /const delegated = !executionAccess\.ok && await canSignDelegatedClosure\(context, id\)/);
  assert.match(route, /if \(!executionAccess\.ok && !delegated\) return executionAccess\.response/);
  assert.doesNotMatch(route, /accessLevel !== 'ED'/);
  assert.match(route, /executeAtomicClose/);
  assert.doesNotMatch(route,/rpc\('close_work_order_safely'/);
  assert.doesNotMatch(route, /status:\s*['"]closed['"]/);
});

test('generic work-order completion cannot bypass the dedicated close authority', async () => {
  const route = await readFile(workOrderRouteUrl, 'utf8');
  const list = await readFile(new URL('../components/maintenance/work-order-list.tsx', import.meta.url), 'utf8');
  const tires = await readFile(new URL('../app/api/maintenance/tires/action/route.ts', import.meta.url), 'utf8');
  const field = await readFile(new URL('../app/api/field/work-orders/route.ts', import.meta.url), 'utf8');
  assert.match(route, /body\.status = body\.status\.trim\(\)\.toLowerCase\(\)/);
  assert.match(route, /\['completed', 'closed'\]\.includes\(body\.status\)/);
  assert.doesNotMatch(route, /rpc\('close_work_order_safely'/);
  assert.match(route, /update\.eq\('status', currentOrderState\.status\)/);
  assert.doesNotMatch(list, /<SelectItem value="(?:completed|closed)"/);
  assert.match(list, /ordenes-trabajo\/cierre\?workOrderId=/);
  assert.doesNotMatch(tires, /status:\s*['"]completed['"]/);
  assert.match(tires, /statusAfter = 'in_repair'/);
  assert.match(tires, /requireOperationalMaintenanceWorkOrder/);
  assert.match(tires, /from\('tire_master'\)[\s\S]*?\.eq\('organization_id', context\.organizationId\)/);
  const fieldAtomic=await readFile(new URL('../docs/production/sql/maintenance-field-writers-v2.review.sql', import.meta.url),'utf8');
  assert.match(field,/motil_field_action_preview_v2/);
  assert.match(field,/p_expected_status:workOrder.status/);
  assert.match(fieldAtomic,/w.status IS DISTINCT FROM p_expected_status/);
  assert.match(fieldAtomic,/FOR UPDATE/);
  assert.match(fieldAtomic,/w.assigned_person_id IS DISTINCT FROM p_person/);
});


test('in-progress work orders allow text corrections but block structural replanning', async () => {
  const route = await readFile(workOrderRouteUrl, 'utf8');
  const detail = await readFile(new URL('../components/maintenance/work-order-detail.tsx', import.meta.url), 'utf8');

  assert.match(route, /currentStatus === 'in_progress'/);
  assert.match(route, /\['work_type', 'priority', 'scheduled_date', 'assigned_person_id', 'cost_center_id'\]/);
  assert.match(route, /permite corregir el nombre o la descripción/);
  assert.match(route, /\['completed', 'closed', 'cancelled', 'canceled'\]\.includes\(currentStatus\)/);
  assert.match(detail, /La OT está en curso\. Puedes corregir el nombre o la descripción/);
  assert.match(detail, /workOrder\.status === 'in_progress' \? \{/);
});


test('planner work-order detail exposes a one-click edit action', async () => {
  const detail = await readFile(new URL('../components/maintenance/work-order-detail.tsx', import.meta.url), 'utf8');
  assert.match(detail, /<Pencil className="mr-2 h-4 w-4" \/>Editar/);
  assert.match(detail, /id="edit-work-order"/);
  assert.match(detail, /setEditOpen\(true\)/);
  assert.match(detail, /scrollIntoView\(\{ behavior: 'smooth', block: 'start' \}\)/);
});
