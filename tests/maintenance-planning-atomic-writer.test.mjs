import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const route=src('app/api/planning/maintenance/route.ts');
const sql=src('docs/production/sql/maintenance-planning-writers-v2.review.sql');
const page=src('app/dashboard/mantenimiento/planificacion/recursos/page.tsx');
test('planner full organization read and independent write capabilities are explicit',()=>{
 assert.match(route,/MODULE_KEYS.MANT_OPERACIONES/);assert.match(route,/MODULE_KEYS.MANT_RECURSOS/);
 assert.match(route,/getMaintenanceWorkOrderCreationCapability/);assert.match(route,/!workshop.isWorkshopHead/);
 assert.match(route,/canReplan: access.canReplan && planningMutationReady/);
 assert.match(route,/canManageWindows: access.canManageWindows && planningMutationReady/);
});
test('preview-only mutation routes perform one exact RPC, no direct writes',()=>{
 const mutation=route.slice(route.indexOf('export async function POST'));
 assert.match(mutation,/motil_planning_window_preview_v1/);assert.match(mutation,/motil_planning_replan_preview_v1/);
 assert.doesNotMatch(mutation,/\.insert\(|\.update\(|\.delete\(/);
 assert.ok(mutation.indexOf('atomicClosePreviewAllowed(process.env)')<mutation.indexOf('getOrganizationContext(request)'));
});
test('planner uses advisory lock then parent lock, preimage, status, role and transaction event',()=>{
 assert.equal((sql.match(/pg_advisory_xact_lock\(hashtextextended\('motil-planning:'/g)||[]).length,2);
 assert.match(sql,/WHERE organization_id=p_org AND id=p_ot FOR UPDATE/);
 assert.match(sql,/previous IS DISTINCT FROM p_expected/);
 assert.match(sql,/w.timer_status IS DISTINCT FROM 'idle'/);
 assert.match(sql,/employment_status='active'/);
 assert.match(sql,/work_order_replanned/);
 assert.match(sql,/PLANNING_ASSET_DOUBLE_BOOKED/);assert.match(sql,/PLANNING_RESOURCE_UNAVAILABLE/);
 assert.match(sql,/SELECT false/);
});
test('resource page preserves immutable displayed preimage and records conflict without automatic change',()=>{
 assert.match(page,/setExpected\(\{scheduled_date:order.scheduled_date/);
 assert.match(page,/assignedPersonId === 'none' \? null : assignedPersonId, expected/);
 assert.match(page,/!data\?\.canReplan/);assert.match(page,/!data\?\.canManageWindows/);
 assert.match(page,/no se reprogramaron/);
});

