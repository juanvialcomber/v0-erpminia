import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {isCanonicalPurchaseId,receiptEvidenceState} from '../lib/procurement/order-receipt-evidence.mjs';

const native={order_origin:'motil_native',receipt_count:1,ordered_qty:'3.0000',received_qty:'2.0000',pending_qty:'1.0000'};
test('only linked native coverage can establish an operational receipt',()=>{
  assert.equal(receiptEvidenceState({...native,order_origin:'legacy_import'}),'not_verified');
  assert.equal(receiptEvidenceState({...native,order_origin:'external_other'}),'not_verified');
  assert.equal(receiptEvidenceState(null),'not_verified');
  assert.equal(receiptEvidenceState({...native,receipt_count:0}),'not_linked');
  assert.equal(receiptEvidenceState({...native,receipt_count:null}),'not_verified');
});
test('receipt states distinguish partial, unconfirmed, and recorded with no pending quantity',()=>{
  assert.equal(receiptEvidenceState(native),'partial');
  assert.equal(receiptEvidenceState({...native,received_qty:'3',pending_qty:'0.0000'}),'recorded_no_pending');
  for(const pending_qty of [null,'','unknown',true,-1,'1e-7']) {
    assert.equal(receiptEvidenceState({...native,pending_qty}),'recorded_unconfirmed');
  }
});
test('shared receipt query uses a canonical UUID, existing module gates, and no financial fields',()=>{
  assert.equal(isCanonicalPurchaseId('12345678-1234-1234-1234-123456789abc'),true);
  assert.equal(isCanonicalPurchaseId('29503'),false);
  const s=readFileSync('app/api/procurement/order-receipt-evidence/route.ts','utf8');
  assert.match(s,/MODULE_KEYS\.FIN_FINANZAS/);
  assert.match(s,/MODULE_KEYS\.FIN_COMPRAS/);
  assert.match(s,/permitted\.organizationId/);
  assert.match(s,/\.eq\('organization_id',context.organizationId\)\.eq\('purchase_order_id',id\)/);
  assert.doesNotMatch(s,/amount|payment|export async function (POST|PUT|DELETE|PATCH)|\.(insert|upsert|update|delete)\(/);
});
