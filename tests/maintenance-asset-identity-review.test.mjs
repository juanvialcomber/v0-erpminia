import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sql=readFileSync(new URL('../docs/production/sql/maintenance-asset-identity-resolution-v2.review.sql',import.meta.url),'utf8');
test('legacy signature is retained and exact catalog preimage fences server execution',()=>{
 assert.match(sql,/5fe82a0647ab1914b0f27c46342763c5/);
 assert.match(sql,/REVOKE EXECUTE ON FUNCTION public.resolve_missing_work_order_asset_identity_v1\(uuid,uuid,uuid,uuid\) FROM PUBLIC,anon,authenticated,service_role/);
 assert.doesNotMatch(sql,/DROP FUNCTION.*resolve_missing_work_order_asset_identity_v1/);
 assert.match(sql,/SELECT false/);
});
test('identity derives actor, locks tenant OT and exact source/target, rejects execution and snapshot',()=>{
 assert.match(sql,/current_application_user_id\(\)/);
 assert.match(sql,/organization_id=p_org AND id=p_ot FOR UPDATE/);
 assert.match(sql,/motil_assert_workshop_scope_preview_v1/);
 assert.match(sql,/w.timer_status IS DISTINCT FROM 'idle'/);
 assert.match(sql,/ASSET_IDENTITY_SNAPSHOT_EXISTS/);
 assert.match(sql,/expected IS DISTINCT FROM p_expected/);
});
test('existing canonical FK and approved one-hop alias are sole evidence paths',()=>{
 assert.match(sql,/source.id IS DISTINCT FROM target.id/);
 assert.match(sql,/canonical\.asset_identity_aliases\//);
 assert.match(sql,/ASSET_IDENTITY_ALIAS_CHAIN_BLOCKED/);
 assert.match(sql,/w.asset_id IS NULL/);
 assert.doesNotMatch(sql.replace(/^\s*--.*$/gm,''),/ILIKE|similarity\s*\(|asset_name\s*=|cost_center_id\s*=/i);
});
test('identity event is atomic; no child or financial mapping rewritten',()=>{
 assert.match(sql,/UPDATE public.maintenance_work_orders SET canonical_asset_id=target.id,updated_at=stamp/);
 assert.match(sql,/INSERT INTO public.work_order_events/);
 assert.match(sql,/ASSET_IDENTITY_LINKED_EVIDENCE_EXISTS/);
 assert.match(sql,/request_id/);
 assert.doesNotMatch(sql,/UPDATE (public\.(stock_movements|work_order_parts|work_order_closure_cost_snapshots)|canonical\.assets)/);
});

