import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
const runtimeRoute=await readFile(new URL('../app/api/maintenance/work-order-runtime-evidence/route.ts',import.meta.url),'utf8');
const standardPlanRoute=await readFile(new URL('../app/api/maintenance/work-orders/[id]/standard-plan/route.ts',import.meta.url),'utf8');
const writers=await readFile(new URL('../docs/production/sql/maintenance-plan-runtime-writers-v2.review.sql',import.meta.url),'utf8');
test('runtime evidence uses one scoped writer RPC with no authorization-error multi-write fallback',()=>{
 assert.match(runtimeRoute,/requireAssignedMaintenanceExecution/);
 assert.match(runtimeRoute,/requireOperationalMaintenanceWorkOrder/);
 assert.match(runtimeRoute,/motil_record_runtime_evidence_preview_v2/);
 assert.doesNotMatch(runtimeRoute,/includes\('sin permisos'\)|assigned_executor_fallback|\.upsert\(/);
 assert.match(writers,/motil_lock_execution_writer_v1\(p_org,p_work_order_id\)/);
 assert.match(writers,/INSERT INTO public.asset_runtime_readings/i);
 assert.match(writers,/INSERT INTO public.work_order_runtime_evidence/i);
});
test('standard plan keeps one writer transaction after canonical authorization',()=>{
 assert.match(standardPlanRoute,/requireAssignedMaintenanceExecution/);
 assert.match(standardPlanRoute,/motil_complete_standard_plan_step_preview_v2/);
 assert.doesNotMatch(standardPlanRoute,/includes\('sin permisos'\)|assigned_executor_fallback|\.upsert\(/);
 assert.match(writers,/FOR UPDATE/);
 assert.match(writers,/INSERT INTO public.work_order_standard_plan_step_executions/i);
 assert.match(writers,/standard_plan_step_completed/);
});
