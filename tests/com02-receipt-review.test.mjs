import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {exactCom02Order,parsePilotOrderNumber,projectCom02ReceiptReview} from '../lib/procurement/com02-receipt-review.mjs';

const page=(data,count=data.length)=>({data,count,error:null});
const order={id:'oc',number:'OC-0042'};
const line={id:'line',orderId:order.id,productId:'sku-id',sku:'SKU',description:'Filtro',unit:'Unidad',ordered:'5.000000'};
const header={id:'receipt',orderId:order.id,number:'REC-7',receivedAt:'2026-12-18T09:03:00Z'};
const receipt={id:'one',receiptId:header.id,orderLineId:line.id,productId:line.productId,received:'3.100001',accepted:'2.1',rejected:'1.000001',receipt:header};

test('order lookup preserves exact case and rejects wildcards; never picks the first duplicate',()=>{
  assert.equal(parsePilotOrderNumber(' OC-0042 '),order.number);
  for(const input of ['OC%','*',[],null,'a b','x'.repeat(51)]) assert.equal(parsePilotOrderNumber(input),null);
  assert.deepEqual(exactCom02Order(page([order]),order.number),{state:'found',order});
  assert.equal(exactCom02Order(page([order,order],3),order.number).state,'ambiguous');
  assert.equal(exactCom02Order(page([]),order.number).state,'not_found');
  assert.throws(()=>exactCom02Order(page([order],3),order.number));
  assert.throws(()=>exactCom02Order(page([order]),'OC-9'));
});
test('only explicit line IDs link receipt; decimal precision and per-folio distinction are retained',()=>{
  const line2={...line,id:'line-two'};
  const result=projectCom02ReceiptReview(order,page([line,line2]),page([receipt,{...receipt,id:'two',received:'1',accepted:'0',rejected:'1'}]));
  assert.equal(result.lines[0].ordered,'5.000000');
  assert.deepEqual(result.lines[0].receipts.map(r=>[r.number,r.received,r.accepted,r.rejected]),[
    ['REC-7','3.100001','2.1','1.000001'],['REC-7','1','0','1'],
  ]);
  assert.deepEqual(result.lines[1].receipts,[]); // same material, not the same line
  assert.equal(Object.hasOwn(result,'deliveredToOT'),false);
});
test('partial reads, impossible arithmetic and inconsistent identity fail closed',()=>{
  for(const row of [{...receipt,received:'2'},{...receipt,accepted:'2.100001'},
    {...receipt,receiptId:'unrelated'},{...receipt,productId:'other'},
    {...receipt,receipt:{...header,orderId:'other'}},{...receipt,orderLineId:'missing'},
    {...receipt,rejected:null}]) {
    assert.throws(()=>projectCom02ReceiptReview(order,page([line]),page([row])));
  }
  assert.throws(()=>projectCom02ReceiptReview(order,page([line]),page([receipt,receipt])));
  assert.throws(()=>projectCom02ReceiptReview(order,page([line],2),page([])));
  assert.throws(()=>projectCom02ReceiptReview(order,page([line]),page([],1)));
  assert.throws(()=>projectCom02ReceiptReview(order,page([line]),page(Array(151).fill(receipt))));
  assert.deepEqual(projectCom02ReceiptReview(order,page([line]),page([])).lines[0].receipts,[]);
});
test('route checks Compras and same tenant, excludes UAT at the root and never writes',()=>{
  const route=readFileSync('app/api/procurement/com02-receipt-review/route.ts','utf8');
  assert.match(route,/MODULE_KEYS.FIN_COMPRAS/);
  assert.match(route,/org!==access.organizationId \|\| context.userId!==access.user.id/);
  assert.match(route,/procurement_intake_requests!inner/);
  assert.match(route,/\.eq\('intake.organization_id',org\)\.eq\('intake.evidence_scope','operational'\)/);
  assert.match(route,/\.eq\('receipt.organization_id',org\)\.eq\('receipt.order_id',order.id\)/);
  assert.doesNotMatch(route,/export.* (POST|PATCH|PUT|DELETE)\(|\.(insert|upsert|update|delete|rpc)\(/);
});
