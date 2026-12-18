import test from 'node:test';
import assert from 'node:assert/strict';
import { rprRetentionIndication } from '../lib/legal/rpr-retention-indication.mjs';

const trace={state:'linked',invoiceId:'49312',folio:'55',orderId:'29503',originCount:9};
const excerpt={scope:'Exact scope',invoice:'F-55',advancePercent:20,retentionPercent:5};
const balance={data:{purchase_invoice_external_id:'49312',currency:'CLP',payment_status:'partially_paid',outstanding:'854065'}};
const compare=(cached,override={})=>rprRetentionIndication(trace,excerpt,cached,{data:{...balance.data,...override}});
test('whole-peso comparison rounds once using decimal strings and returns only an indication',()=>{
  assert.equal(compare('854064.75'),'matches');
  assert.equal(compare('854064.50'),'matches');
  assert.equal(compare('854064.499999999999999'),'differs');
  assert.equal(compare('854064.75',{outstanding:'854065.000000'}),'matches');
  assert.equal(compare('854064.75',{outstanding:'854066'}),'differs');
});
test('missing, incompatible, nonpartial, or ambiguous inputs fail closed',()=>{
  for(const delta of [{currency:'USD'},{payment_status:'paid'},{outstanding:'854064.75'},{outstanding:'0'},{purchase_invoice_external_id:'other'}]){
    assert.equal(compare('854064.75',delta),'unavailable');
  }
  for(const invalid of [null,'',0,'0','-1','NaN','1e4','854064,75']){
    assert.equal(compare(invalid),'unavailable');
  }
  assert.equal(rprRetentionIndication({state:'unverified'},excerpt,'854064.75',balance),'unavailable');
  assert.equal(rprRetentionIndication(trace,null,'854064.75',balance),'unavailable');
  assert.equal(rprRetentionIndication(trace,excerpt,'854064.75',{error:true}),'unavailable');
});
