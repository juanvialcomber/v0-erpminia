import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const src=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('generic isolated preview PATCH uses one scoped transaction and DELETE fails closed',()=>{
 const s=src('app/api/maintenance/work-orders/[id]/route.ts'),q=src('docs/production/sql/maintenance-lifecycle-writers-v2.review.sql');
 assert.ok(s.indexOf("rpc('motil_lifecycle_preview_ready_v2'")<s.indexOf("rpc('motil_patch_work_order_preview_v2'"));
 assert.ok(s.indexOf("rpc('motil_patch_work_order_preview_v2'")<s.indexOf("scopedUpdate(updateData)"));
 assert.match(s,/p_expected: expected, p_values: values/);
 assert.match(s,/LIFECYCLE_DELETE_DISABLED/);
 assert.ok(s.indexOf('LIFECYCLE_DELETE_DISABLED')<s.indexOf(".from('maintenance_work_orders').delete()"));
 assert.match(q,/motil_lock_execution_writer_v1\(p_org,p_ot\)/);
 assert.match(q,/FOR UPDATE/);assert.match(q,/LIFECYCLE_ORDER_CHANGED/);assert.match(q,/LIFECYCLE_BACKWARD_TRANSITION/);
 assert.match(q,/CLOSE_ATOMIC_RPC_REQUIRED/);assert.match(q,/LIFECYCLE_DURATION_INVALID/);
 assert.match(q,/INSERT INTO public\.work_order_events/);assert.match(q,/motil_lifecycle_preview_ready_v2\(\)[\s\S]*?SELECT false/);assert.match(q,/canonical\.goods_receipt_lines/);
 assert.doesNotMatch(q,/DELETE FROM public\.maintenance_work_orders/);
});
