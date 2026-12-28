import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { describeReplenishment, isReplenishmentCandidate, replenishmentWindow } from '../lib/bodega/replenishment-review.mjs';

const need = {id:'need',workOrderId:'ot',productId:'p',orderStatus:'in_progress',status:'procurement_needed',shortage:'5'};
const line = {id:'line',requirementId:'need',productId:'p',requestId:'req',unit:'Unidad',request:{scope:'operational',workOrderId:'ot',status:'ordered',number:'SCI-01'}};
const order = {id:'ol',intakeLineId:'line',orderId:'o',productId:'p',unit:'unidad',ordered:'5.000001',order:{requestId:'req',status:'partially_received',number:'OC-01'}};
const receipt = {id:'receipt',orderLineId:'ol',productId:'p',accepted:'2.000001',received:'3.000001',receipt:{orderId:'o'}};

test('historical or fulfilled requirements are not new replenishment demand',()=>{
  assert.equal(describeReplenishment({...need,orderStatus:'completed'},[],[],[]),null);
  assert.equal(isReplenishmentCandidate({...need,status:'fulfilled'}),false);
  assert.equal(isReplenishmentCandidate({...need,orderStatus:null}),false);
  assert.equal(isReplenishmentCandidate({...need,status:'pending',shortage:null}),false);
  assert.equal(isReplenishmentCandidate({...need,status:'received',shortage:0}),true);
});

test('only exact operational requirement links are reused; conflicting identities fail closed',()=>{
  assert.equal(describeReplenishment(need,[],[],[]).state,'not_linked');
  assert.equal(describeReplenishment(need,null,null,null).state,'unavailable');
  assert.equal(describeReplenishment(need,[{...line,request:{...line.request,scope:'uat'}}],[],[]).state,'not_linked');
  assert.equal(describeReplenishment(need,[{...line,request:{...line.request,scope:null}}],[],[]).state,'review');
  assert.equal(describeReplenishment(need,[{...line,productId:'other'}],[],[]).state,'review');
  assert.equal(describeReplenishment(need,[{...line,request:{...line.request,workOrderId:'other-ot'}}],[],[]).state,'review');
  assert.equal(describeReplenishment(need,[line,{...line,id:'other-line'}],[order],[]).state,'review');
  assert.equal(describeReplenishment(need,[{...line,request:{...line.request,status:'submitted'}}],[],[]).state,'requested');
  assert.equal(describeReplenishment(need,[line],[{...order,unit:'caja'}],[]).state,'review');
  assert.equal(describeReplenishment(need,[line],[order],[]).requestNumber,'SCI-01');
});

test('only accepted quantity counts; exact pending, partial and received amounts stay distinct',()=>{
  assert.equal(describeReplenishment(need,[line],[order],[]).accepted,null);
  assert.deepEqual(describeReplenishment(need,[line],[order],[receipt]),{
    state:'receipt_partial',requestNumber:'SCI-01',orderNumber:'OC-01',ordered:'5.000001',accepted:'2.000001',unit:'unidad',
  });
  assert.equal(describeReplenishment(need,[line],[order],[receipt,{...receipt,id:'2',accepted:'2',received:'2'}]).accepted,'4.000001');
  assert.equal(describeReplenishment(need,[line],[order],[{...receipt,accepted:'5.000001',received:'5.000001'}]).state,'receipt_complete');
  assert.equal(describeReplenishment(need,[line],[order],[{...receipt,receipt:{orderId:'other'}}]).state,'review');
  assert.equal(describeReplenishment(need,[line],[order],[receipt,receipt]).state,'review');
  assert.equal(describeReplenishment(need,[line],[order],[{...receipt,accepted:'4'}]).state,'review');
});

test('Chilean weekly groups use the supplied business day, retaining overdue and undated demand',()=>{
  assert.equal(replenishmentWindow('2026-12-16','2026-12-17'),'overdue');
  assert.equal(replenishmentWindow('2026-12-20','2026-12-17'),'this_week');
  assert.equal(replenishmentWindow('2026-12-21','2026-12-17'),'later');
  assert.equal(replenishmentWindow('2026-12-20','2026-12-20'),'this_week');
  assert.equal(replenishmentWindow('2027-01-03','2026-12-28'),'this_week');
  assert.equal(replenishmentWindow(null,'2026-12-17'),'undated');
  assert.equal(replenishmentWindow('2026-02-30','2026-12-17'),'undated');
});

test('existing Bodega view reads bounded documented fulfillment without writing a procurement request',()=>{
  const p=readFileSync('app/api/bodega/maintenance-supply/route.ts','utf8');
  const q=readFileSync('lib/bodega/replenishment-evidence.ts','utf8');
  assert.match(p,/requireModuleAccess\(request, MODULE_KEYS\.BODEGA_INVENTARIO\)/);
  assert.match(p,/access\.organizationId !== context\.organizationId/);
  assert.equal((q.match(/\.eq\('organization_id', org\)/g)??[]).length,3);
  assert.match(q,/\.in\('material_requirement_id', batch\.map/);
  assert.match(q,/accepted:quantity_accepted::text/);
  assert.doesNotMatch(p+q,/\.(insert|upsert|update|delete|rpc)\(/);
});


test('OT receipt trail verifies exact order, canonical unit and receipt identity without allocating stock',()=>{
  const req={...need,unit:'unidad',status:'pending',shortage:null};
  const purchase={...order,order:{...order.order,workOrderId:'ot'}};
  const r={...receipt,receiptId:'receipt-header',rejected:'1',receipt:{id:'receipt-header',orderId:'o',number:'REC-001',receivedAt:'2026-12-18T15:00:00Z'}};
  const read=(patch={})=>describeReplenishment(req,[line],[patch.order??purchase],patch.receipts??[r],{includeTrace:true});
  const result=read();
  assert.equal(result.state,'receipt_partial');
  assert.equal(result.accepted,'2.000001');
  assert.deepEqual(result.receiptLines,[{id:'receipt',receiptNumber:'REC-001',receivedAt:'2026-12-18T15:00:00Z',received:'3.000001',accepted:'2.000001',rejected:'1'}]);
  assert.equal(read({order:{...purchase,order:{...purchase.order,workOrderId:'other'}}}).state,'review');
  assert.equal(read({order:{...purchase,unit:'kg'}}).state,'review');
  for(const row of [{...r,receiptId:'other'},{...r,rejected:'1.000001'},{...r,receipt:{...r.receipt,receivedAt:'bad'}}])assert.equal(read({receipts:[row]}).state,'review');
  assert.equal(read({receipts:[r,r]}).state,'review');
  assert.equal(describeReplenishment(req,[],[],[],{includeTrace:true}).state,'not_linked');
  assert.equal(describeReplenishment(req,null,null,null,{includeTrace:true}).state,'unavailable');
  assert.equal(describeReplenishment({...req,orderStatus:'closed'},[line],[purchase],[r],{includeTrace:true}),null);
});

test('receipt trail uses the protected exact requirement and presents only trace, never allocation',()=>{
  const api=readFileSync('app/api/bodega/maintenance-supply/voucher-decision/route.ts','utf8');
  const ui=readFileSync('components/bodega/work-order-voucher-decision-panel.tsx','utf8');
  assert.match(api,/decision.values&&reqPeers.count===1/);
  assert.match(api,/readReplenishmentEvidence\(context,\[\{/);
  assert.match(api,/includeTrace:true/);
  assert.match(ui,/com02CaseHref\(f.folio,linkedOrder\)/);
  assert.match(ui,/access.canView\('fin_compras'\)/);
  assert.match(ui,/No acreditan que la entrega provenga físicamente de esa recepción/);
  assert.doesNotMatch(api,/\.(insert|update|delete|rpc)\(|function POST/);
});

test('partial receipt and same-OT voucher evidence remain independent, even when quantities coincide',async()=>{
  const {workOrderVoucherDecision}=await import('../lib/bodega/work-order-voucher-decision.mjs');
  const purchase={...order,order:{...order.order,workOrderId:'ot'}};
  const r={...receipt,receiptId:'r1',rejected:'1',receipt:{id:'r1',orderId:'o',number:'REC-001',receivedAt:'2026-12-18T15:00:00Z'}};
  const trail=describeReplenishment({...need,unit:'unidad'},[line],[purchase],[r],{includeTrace:true});
  const voucher=workOrderVoucherDecision({requirement:{status:'procurement_needed',work_order_id:'ot',canonical_product_id:'p',requested:'5.000001'},
    order:{id:'ot',created_by:'person',status:'in_progress'},product:{id:'p',unit:'unidad',is_active:true,validation_status:'valid'},selection:null,stock:null,
    vouchers:[{id:'v',folio:'18',work_order_id:'ot',expires_at:'2026-12-19T00:00:00Z',status:'delivered',lines:[{id:'vl',canonical_product_id:'p',unit:'unidad',requested:'5.000001',delivered:'2.000001'}]}],
    movements:[{stock_movement_id:'m',reference_id:'v',unit:'unidad',quantity:'1'}],pending:[{id:'q',voucher_id:'v',voucher_line_id:'vl',quantity:'1.000001',unit:'unidad'}],deliveryEnabled:true,now:Date.parse('2026-12-18T16:00:00Z')});
  assert.equal(trail.accepted,'2.000001');
  assert.equal(voucher.key,'reconcile');
  assert.deepEqual(voucher.values.deliveryFolios,[{folio:'18',handed:'2.000001',posted:'1',pending:'1.000001',untracked:'0'}]);
  assert.equal(voucher.values.remaining,null);
  assert.equal(voucher.values.available,null);
});
