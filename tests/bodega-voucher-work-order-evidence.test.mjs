import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {exactVoucherWorkOrder,verifiedVoucherWorkOrder} from '../lib/bodega/voucher-work-order-evidence.mjs';
import {com02PilotReview} from '../lib/bodega/com02-pilot-review.mjs';

test('exact lookup retains historical OTs without treating a DB failure as an absent link',()=>{
  const rec={id:'exact-ot',work_order_number:'OT-42'};
  for(const status of ['completed','cancelled','closed']) assert.deepEqual(exactVoucherWorkOrder('exact-ot',{...rec,status}),
    {state:'historical',id:'exact-ot',number:'OT-42'});
  assert.equal(exactVoucherWorkOrder('exact-ot',{...rec,status:'open'}).state,'open');
  assert.equal(exactVoucherWorkOrder('exact-ot',{...rec,status:'new-unknown'}).state,'status_unavailable');
  assert.deepEqual(exactVoucherWorkOrder('exact-ot',null),{state:'unavailable'});
  assert.deepEqual(exactVoucherWorkOrder('different',rec),{state:'unavailable'});
  assert.deepEqual(exactVoucherWorkOrder(null,null),{state:'not_linked'});
});
test('COM-02 trusts only the exact linked ID, not the 100 open OTs in the request picker',()=>{
  const evidence={state:'historical',id:'ot-1',number:'OT-HISTORY'};
  const payload={rows:[{folio:9,work_order_id:'ot-1',warehouse_id:'central'}],warehouses:[{id:'central',code:'002'}],orders:[]};
  assert.deepEqual(com02PilotReview({...payload,workOrderEvidence:evidence},'9').workOrder,evidence);
  assert.equal(com02PilotReview({...payload,orders:[{id:'ot-1',work_order_number:'OT-WRONG'}]},'9').workOrder.state,'unavailable');
  assert.equal(verifiedVoucherWorkOrder('ot-1',{...evidence,id:'ot-4'}).state,'unavailable');
});
test('lookup keys come only from the already-authorized exact voucher; the open picker is unchanged',()=>{
  const route=readFileSync('app/api/bodega/vales/route.ts','utf8');
  const section=route.slice(route.indexOf('let query ='),route.indexOf('const productIds = Array.from'));
  assert.match(section,/if \(!access.can_approve && !access.can_deliver\) query = query.eq\('requested_by', context.userId\)/);
  assert.match(section,/if \(folio && voucherRows.length === 1\)/);
  assert.match(section,/linkedId = voucherRows\[0\].work_order_id/);
  assert.match(section,/\.eq\('organization_id', org\)\.eq\('id', linkedId\).maybeSingle\(\)/);
  assert.match(section,/not\('status', 'in', '\(completed,cancelled,closed\)'\).*limit\(100\)/);
});
