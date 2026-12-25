import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const close=readFileSync('app/api/maintenance/work-orders/[id]/close/route.ts','utf8');
const queue=readFileSync('app/api/maintenance/work-order-close-queue/route.ts','utf8');

test('closure query only exposes work in progress even for a pinned order',()=>{
  assert.match(queue,/from\('work_order_close_readiness_v2'\)[\s\S]*?\.eq\('organization_id', context\.organizationId\)\s*\.eq\('status', 'in_progress'\)/);
  assert.match(queue,/if \(requestedWorkOrderId\) readinessQuery = readinessQuery\.eq\('work_order_id', requestedWorkOrderId\)/);
  assert.match(queue,/filter\(row => row\.status === 'in_progress'\)/);
});
test('close endpoint checks work in progress before terminating timer or writing details',()=>{
  assert.match(close,/closureOrder\?\.status !== 'in_progress'/);
  assert.match(close,/timerState\?\.status !== 'in_progress'/);
  assert.ok(close.indexOf("timerState?.status !== 'in_progress'")<close.indexOf("rpc('update_work_order_timer'"));
  assert.match(close,/\.update\(closureData\)\s*\.eq\('id', id\)\.eq\('organization_id', context\.organizationId\)\.eq\('status', 'in_progress'\)\.select\('id'\)\.maybeSingle\(\)/);
  assert.match(close,/if \(!detailsSaved\)/);
});
test('closing a single OT records work duration without inventing downtime, availability or MTTR',()=>{
  assert.match(close,/actual_duration_hours: effectiveHours/);
  assert.doesNotMatch(close,/down_time_hours:|from\('equipment_availability'\)|typedWorkOrder\.start_date|mttr: effectiveHours/);
  assert.match(close,/mttr: null, downtime_hours: null, availability_percentage: null, availability_status: 'insufficient_evidence'/);
});
test('existing execution, evidence and planned closure controls remain in place',()=>{
  for(const check of ['requireAssignedMaintenanceExecution','canSignDelegatedClosure','validDelegatedDeclaration','isScheduledPreventiveOrder','motil_scheduled_preventive_close_ready_v1','isFluidClosureDeclarationCurrent','work_order_evidence_files','close_work_order_safely'])assert.ok(close.includes(check),check);
});
