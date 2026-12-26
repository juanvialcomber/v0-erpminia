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
const atomic=readFileSync('docs/production/sql/maintenance-close-atomic-v2.review.sql','utf8');
const preview=readFileSync('docs/production/sql/maintenance-close-preview-v1.review.sql','utf8');
const transport=readFileSync('lib/maintenance/atomic-close-api.mjs','utf8');
test('close endpoint invokes one transaction; checks in-progress state and cycle under row lock',()=>{
  assert.match(close,/atomicClosePreviewAllowed\(process.env\)/);
  assert.match(close,/executeAtomicClose\(/);
  assert.doesNotMatch(close,/\.update\(|rpc\('update_work_order_timer'|rpc\('close_work_order_safely'/);
  assert.match(preview,/FOR UPDATE/);
  assert.match(preview,/v_sequence<>p_expected_previous_closure_sequence/);
  assert.match(atomic,/w.status IS DISTINCT FROM 'in_progress'/);
  assert.ok(atomic.indexOf("IF w.status IS DISTINCT FROM 'in_progress'")<atomic.indexOf("PERFORM public.update_work_order_timer"));
  assert.match(atomic,/WHERE id=w.id AND organization_id=w.organization_id AND status='in_progress'/);
});
test('closing a single OT records work duration without inventing downtime, availability or MTTR',()=>{
  assert.match(transport,/actual_duration_hours:hours/);
  assert.match(transport,/mttr:null,downtime_hours:null,availability_percentage:null,availability_status:'insufficient_evidence'/);
  assert.doesNotMatch(atomic,/UPDATE public.equipment_availability|down_time_hours\s*=/i);
  assert.match(atomic,/v_hours:=CASE WHEN v_delegated THEN coalesce\(v_timer_hours,0\)/);
});
test('existing execution, evidence and planned closure controls remain in the atomic transaction',()=>{
  for(const check of ['requireAssignedMaintenanceExecution','canSignDelegatedClosure'])assert.ok(close.includes(check),check);
  for(const check of ['motil_scheduled_preventive_close_ready_v1','work_order_evidence_files','fluid_closure_declared','CLOSE_FLUID_DECLARATION_STALE','close_work_order_safely'])assert.ok(atomic.includes(check),check);
  assert.match(preview,/v_decl.payload->'evidence_signature' IS DISTINCT FROM v_signature/);
});
