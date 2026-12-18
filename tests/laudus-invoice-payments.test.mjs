import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LAUDUS_PAYMENT_PREVIEW_LIMIT,formatLaudusAppliedAmount,sourceInvoicePaymentPreview} from '../lib/finance/laudus-invoice-payments.mjs';

const application={paymentId:'8140',currency:'CLP',applied:'19472676'};
const header={externalId:'8140',issuedAt:'2026-10-23T00:00:00Z',deposited:true,bank:'bank-private',account_other:'account-private'};
test('applications preserve amounts as strings and separate the Laudus deposit flag',()=>{
  const output=sourceInvoicePaymentPreview([application],1,[header],'CLP');
  assert.deepEqual(output.rows,[{paymentId:'8140',sourceDate:'2026-10-23',headerVerified:true,depositFlag:true,currency:'CLP',applied:'19472676',amountState:'reported'}]);
  assert.equal(formatLaudusAppliedAmount('9007199254740993.0001','CLP'),'CLP 9.007.199.254.740.993,0001');
  assert.equal(formatLaudusAppliedAmount('0','CLP'),'CLP 0');
});
test('missing or duplicate payment headers cannot claim a deposit',()=>{
  for(const headers of [[],[header,header],[{...header,externalId:'488'}]]){
    const [row]=sourceInvoicePaymentPreview([application],1,headers,'CLP').rows;
    assert.equal(row.headerVerified,false);
    assert.equal(row.depositFlag,null);
  }
});
test('currency mismatch is never converted, same payment allocations are not merged, and page counts fail closed',()=>{
  const result=sourceInvoicePaymentPreview([application,{...application,currency:'USD'}],2,[header],'CLP');
  assert.equal(result.rows.length,2);
  assert.equal(result.rows[1].applied,null);
  assert.equal(result.rows[1].amountState,'currency_unverified');
  assert.equal(sourceInvoicePaymentPreview(Array(LAUDUS_PAYMENT_PREVIEW_LIMIT).fill(application),25,[header],'CLP').truncated,true);
  assert.throws(()=>sourceInvoicePaymentPreview([application],3,[],'CLP'),/Cobertura/);
  assert.deepEqual(sourceInvoicePaymentPreview([],0,[],'CLP'),{total:0,truncated:false,rows:[]});
});
test('route is Finance-only and filters allocations and headers by the same exact source',()=>{
  const route=readFileSync('app/api/finance/laudus-invoice-payments/route.ts','utf8');
  assert.match(route,/MODULE_KEYS\.FIN_FINANZAS/);
  assert.match(route,/access\.organizationId!==org/);
  assert.match(route,/\.eq\('organization_id',org\)\.eq\('source_id',source\)\.eq\('purchase_invoice_external_id',invoiceId\)/);
  assert.match(route,/\.eq\('organization_id',org\)\.eq\('source_id',source\)\.in\('external_id',paymentIds\)/);
  assert.match(route,/bankReconciliationVerified:false/);
  assert.doesNotMatch(route,/account_other|source_payload|\.insert\(|\.upsert\(|\.update\(|\.delete\(/);
});
