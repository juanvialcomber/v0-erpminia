import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviewedLaudusServiceEvidence,isReviewedServiceFocus} from '../lib/finance/laudus-service-evidence.mjs';

const org='2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
const invoiceId='49312', orderId='29503';
const header={doc_number:'55',supplier_external_id:'2006'};
const preview={total:9,truncated:false,rows:Array.from({length:9},()=>({description:' Servicios Varios '}))};
const hint={kind:'service',invoiceId,orderId};
test('only the reviewed RPR source with all nine service lines offers the conformity path',()=>{
  assert.deepEqual(reviewedLaudusServiceEvidence(org,invoiceId,header,preview),hint);
  for (const args of [
    ['another-org',invoiceId,header,preview],
    [org,'same-folio-different-id',header,preview],
    [org,invoiceId,{...header,supplier_external_id:'different'},preview],
    [org,invoiceId,{...header,doc_number:'56'},preview],
    [org,invoiceId,header,{...preview,truncated:true}],
    [org,invoiceId,header,{...preview,total:10}],
    [org,invoiceId,header,{...preview,rows:preview.rows.slice(0,8)}],
    [org,invoiceId,header,{...preview,rows:[...preview.rows.slice(0,8),{description:'Materiales varios'}]}],
    [org,invoiceId,header,{...preview,rows:[...preview.rows.slice(0,8),{description:null}]}],
  ]) assert.equal(reviewedLaudusServiceEvidence(...args),null);
});
test('the hint cannot cross a duplicate printed folio or a different internal OC',()=>{
  assert.equal(isReviewedServiceFocus(hint,{id:invoiceId,number:'55'},orderId),true);
  assert.equal(isReviewedServiceFocus(hint,{id:'other',number:'55'},orderId),false);
  assert.equal(isReviewedServiceFocus(hint,{id:invoiceId,number:'55'},'other'),false);
  assert.equal(isReviewedServiceFocus(hint,null,orderId),false);
});
test('only the exact focused invoice uses the service hint; receipt elsewhere requires explicit opening',()=>{
  const view=readFileSync('components/finance/laudus-order-trace.tsx','utf8');
  const request=readFileSync('components/finance/purchase-evidence-request.tsx','utf8');
  assert.match(view,/isReviewedServiceFocus\(sourceLines.data\?\.serviceEvidence,invoiceView.selected,orderId\)/);
  assert.match(view,/invoiceView.selected && !serviceEvidence\?<OptionalOrderReceipt/);
  assert.match(view,/opened&&<OrderReceiptEvidence/);
  assert.match(request,/manualKind\?\?recommendation\?\?'unspecified'/);
  assert.doesNotMatch(request,/fetch\(|method:\s*['"]POST/);
});
