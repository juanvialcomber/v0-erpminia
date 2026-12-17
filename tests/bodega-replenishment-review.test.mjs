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
