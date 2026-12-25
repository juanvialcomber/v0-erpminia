import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const sql=src('docs/production/sql/maintenance-direct-client-fence-v1.review.sql');
const route=src('app/api/mantenimiento/mobile-quick-complete/route.ts');
const legacy=src('lib/services/workorder.service.ts');
const ui=src('components/maintenance/mobile-simple-flow.tsx');
test('legacy mobile route performs authenticated scoped read and never writes or claims success',()=>{
 assert.match(route,/getOrganizationContext\(request\)/);
 assert.match(route,/\.eq\('organization_id',context\.organizationId\)/);
 assert.match(route,/workshopHeadCanAccessOrder/);
 assert.match(route,/requireAssignedMaintenanceExecution/);
 assert.match(route,/canSignDelegatedClosure/);
 assert.match(route,/CLOSE_CANONICAL_FLOW_REQUIRED/);
 assert.match(route,/ordenes-trabajo\/cierre\?workOrderId=/);
 assert.match(route,/status:409/);
 assert.doesNotMatch(route,/\.update\(|\.insert\(|\.delete\(|\.rpc\(|success:\s*true/);
});
test('old mobile component routes QR selection to canonical detail and never claims local photo submitted',()=>{
 assert.match(ui,/router\.push\('\/dashboard\/mantenimiento\/ordenes-trabajo\//);
 assert.doesNotMatch(ui,/mobile-quick-complete|Orden completada exitosamente|MobilePhotoCapture|photoUrl/);
 assert.match(ui,/data\?\.workOrders/);
 assert.match(ui,/const value=code\.trim\(\)/);
 assert.match(ui,/matches\.length!==1/);
 assert.doesNotMatch(ui,/\.includes\(code\.toLowerCase\(\)\)/);
});
test('legacy service terminal method fails closed without touching database and preserves signature',()=>{
 const method=legacy.slice(legacy.indexOf('static async completeWorkOrder'),legacy.indexOf('static async getMTTRStats'));
 assert.match(method,/CLOSE_CANONICAL_FLOW_REQUIRED/);
 assert.match(method,/Promise<never>/);
 assert.doesNotMatch(method,/getSupabaseClient|\.update\(|\.rpc\(/);
});
test('direct client fence handles explicit column ACL and updatable legacy view, preserving service rights and reads',()=>{
 assert.match(sql,/REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER/);
 assert.match(sql,/IF supports_maintain THEN EXECUTE format\('REVOKE MAINTAIN/);
 assert.match(sql,/server_version_num/);
 assert.match(sql,/REVOKE INSERT\(%s\),UPDATE\(%s\),REFERENCES\(%s\)/);
 assert.match(sql,/work_order_cost_summary/);
 assert.match(sql,/has_any_column_privilege/);
 assert.match(sql,/MB12_FENCE_CLIENT_READ_CHANGED/);
 assert.match(sql,/MB12_FENCE_SERVICE_CHANGED/);
 assert.match(sql,/SELECT false/);
 assert.doesNotMatch(sql,/REVOKE SELECT/);
});

