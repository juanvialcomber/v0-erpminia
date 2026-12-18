import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {voucherMovementEvidence as read} from '../lib/bodega/voucher-movement-evidence.mjs';
import {com02PilotReview} from '../lib/bodega/com02-pilot-review.mjs';

const voucher={id:'voucher',workOrderId:'ot',warehouseId:'central',lines:[
  {id:'line',productId:'product',delivered:'3.000001'},
  {id:'other-line',productId:'other-product',delivered:'0'},
]};
const issue={id:'movement',kind:'issue',refDoc:'warehouse_consumption_voucher',voucherId:'voucher',workOrderId:'ot',productId:'product',quantity:'2.000001',position:{warehouseId:'central'}};
const moved={id:'event',lineId:'line',eventQuantity:'2.000001',movementId:'movement'};
const pending={id:'pending',lineId:'line',eventQuantity:'1.000000',movementId:null};
const result=(moves=[issue],events=[moved,pending])=>read(voucher,events,moves);

test('a partial historical issue comes only from the exact event and holds decimal precision',()=>{
  assert.deepEqual(result(),[
    {lineId:'line',state:'recorded',quantity:'2.000001',issueCount:1,withoutIssueCount:1},
    {lineId:'other-line',state:'not_linked'},
  ]);
  assert.equal(result([],[{...pending,eventQuantity:'3.000001'}])[0].state,'not_linked');
  assert.equal(result([],[])[0].state,'not_linked');
});
test('other OT, warehouse, voucher, SKU, wrong quantity or type are not credited',()=>{
  for (const mismatch of [{productId:'other'},{quantity:'2.000002'},{workOrderId:'other'},{voucherId:'other'},{kind:'receipt'},
    {refDoc:'other'},{position:{warehouseId:'other'}}]) assert.equal(result([{...issue,...mismatch}])[0].state,'unavailable');
  assert.equal(result([])[0].state,'unavailable');
  assert.equal(result([issue],[moved])[0].state,'unavailable');
});
test('ambiguous repeated event or repeated stock movement never contributes to a sum',()=>{
  assert.equal(result([issue],[moved,moved]),null);
  assert.equal(result([issue],[moved,{...moved,id:'different'}]),null);
  assert.equal(result([issue],[{...moved,lineId:'foreign'}]),null);
  assert.equal(result([issue,issue]),null);
});
test('only existing authorized folio reviewers read the extra stock history, scoped to voucher and Central',()=>{
  const route=readFileSync('app/api/bodega/vales/route.ts','utf8');
  const readPath=readFileSync('lib/bodega/read-voucher-movement-evidence.ts','utf8');
  assert.match(route,/folio && \(access.can_approve \|\| access.can_deliver\) && exactVoucher/);
  assert.match(route,/centralPosition === exactVoucher.warehouse_id/);
  assert.match(readPath,/\.eq\('organization_id',org\)\.eq\('voucher_id',voucher.id\)\.eq\('action','deliver'\)/);
  assert.match(readPath,/\.eq\('position.organization_id',org\)\.eq\('position.warehouse_id',voucher.warehouseId\)/);
  assert.doesNotMatch(readPath,/\.(insert|update|delete|rpc)\(/);
});
test('review cannot treat absent permission or an unavailable ledger as zero stock',()=>{
  const p={rows:[{folio:1,warehouse_id:'central',warehouse_consumption_voucher_lines:[{id:'line'}]}],warehouses:[{id:'central',code:'002'}]};
  assert.equal(com02PilotReview(p,'1').lines[0].movement,null);
  assert.equal(com02PilotReview({...p,movementEvidence:null},'1').lines[0].movement.state,'unavailable');
  assert.equal(com02PilotReview({...p,movementEvidence:result()},'1').lines[0].movement.state,'recorded');
});
