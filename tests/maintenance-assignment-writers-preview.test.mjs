import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const src=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('review-only assignment gate and atomic review creation are default-disabled and scoped',()=>{
 const q=src('docs/production/sql/maintenance-assignment-writers-v2.review.sql'),route=src('app/api/maintenance/work-orders/route.ts');
 assert.match(q,/motil_assignment_preview_ready_v2\(\)[\s\S]*?SELECT false/);
 assert.match(q,/motil_lock_assignment_parent_v2/);assert.match(q,/FOR UPDATE/);assert.match(q,/ASSIGNMENT_ORDER_FROZEN/);
 assert.match(q,/ASSIGNMENT_RPC_REQUIRED/);assert.match(q,/current_user IS DISTINCT FROM trusted_owner/);
 assert.match(q,/motil_planning_replan_preview_v1[\s\S]*?SECURITY DEFINER/);
 assert.match(q,/motil_patch_work_order_preview_v2[\s\S]*?SECURITY DEFINER/);
 assert.match(q,/REVOKE ALL ON FUNCTION[\s\S]*?motil_apply_assignment_v2/);
 assert.ok(route.indexOf("rpc('motil_assignment_preview_ready_v2'")<route.indexOf("rpc('motil_create_review_work_order_assigned_preview_v2'"));
 assert.ok(route.indexOf("rpc('motil_create_review_work_order_assigned_preview_v2'")<route.indexOf("rpc('create_work_order_from_operational_review'"));
 assert.match(route,/if\(receipt\.idempotentReplay\)[\s\S]*?status:200/);
 assert.match(route,/supplementalPending:true[\s\S]*?status:202/);
});
