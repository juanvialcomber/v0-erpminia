import test from 'node:test';
import assert from 'node:assert/strict';
import {projectOperationalSample} from '../lib/procurement/evidence-sample.mjs';

const row = {invoice_id: 'invoice-demo', invoice_number: 'I-DEMO', order_id: 'order-demo', order_number: 'OC-DEMO', match_status: 'pending', exception_line_count: 0, pending_receipt_line_count: 1};
const receipt = {id: 'receipt-demo', order_id: 'order-demo', receipt_number: 'REC-DEMO', received_at: '2026-01-01T12:00:00Z'};
const proof = {
  workOrderId: 'ot-demo', productId: 'part-demo', unit: 'unidad', ordered: '10',
  receiptLine: {id: 'receipt-line-demo', receiptId: receipt.id, received: '7', accepted: '6', rejected: '1'},
  voucher: {id: 'voucher-line-demo', workOrderId: 'ot-demo', productId: 'part-demo', unit: 'unidad', status: 'delivered', delivered: '2'},
  movement: {id: 'posted-demo', voucherLineId: 'voucher-line-demo', workOrderId: 'ot-demo', postedAt: '2026-01-01T13:00:00Z', quantity: '2'},
  allocation: {receiptLineId: 'receipt-line-demo', voucherLineId: 'voucher-line-demo', movementId: 'posted-demo', quantity: '2'},
};
const linked = {state: 'linked', notReceived: '3', receivedNotAccepted: '1', pendingAcceptance: '4', deliveredToOT: '2', acceptedNotDeliveredToOT: '4'};
const noDelivery = state => ({...linked, state, deliveredToOT: null, acceptedNotDeliveredToOT: null});
const calculate = evidence => projectOperationalSample(row, receipt, evidence).handoff;

test('legacy callers keep the exact shape, status and lack of payment inference', () => {
  assert.deepEqual(projectOperationalSample(row, receipt), {
    invoiceId: row.invoice_id, invoiceNumber: row.invoice_number, orderId: row.order_id, orderNumber: row.order_number,
    status: row.match_status, exceptionLines: 0, pendingReceiptLines: 1,
    receipt: {id: receipt.id, number: receipt.receipt_number, receivedAt: receipt.received_at},
    receiptEvidence: 'recorded_for_order', paymentLinkage: 'not_verified',
  });
  assert.throws(() => projectOperationalSample(row, {...receipt, order_id: 'another-order'}, proof), /Inconsistent operational identity/);
});

test('links only the allocated posted movement and keeps all four gaps distinct', () => {
  assert.deepEqual(calculate(proof), linked);
  assert.deepEqual(calculate({...proof, allocation: {...proof.allocation, quantity: '1.125'}}),
    {...linked, deliveredToOT: '1.125', acceptedNotDeliveredToOT: '4.875'});
});

const variants = [
  ['missing allocation', {...proof, allocation: null}, 'missing_evidence'],
  ['approved is not delivered', {...proof, voucher: {...proof.voucher, status: 'approved', delivered: '0'}, movement: null, allocation: null}, 'missing_evidence'],
  ['wrong movement OT', {...proof, movement: {...proof.movement, workOrderId: 'another-ot'}}, 'conflict'],
  ['delivery beyond acceptance', {...proof, voucher: {...proof.voucher, delivered: '8'}, movement: {...proof.movement, quantity: '8'}, allocation: {...proof.allocation, quantity: '8'}}, 'conflict'],
  ['movement before receipt', {...proof, movement: {...proof.movement, postedAt: '2026-01-01T11:00:00Z'}}, 'conflict'],
  ['same SKU without an explicit receipt line', {...proof, allocation: {...proof.allocation, receiptLineId: 'unrelated-line'}}, 'conflict'],
  ['wrong voucher product', {...proof, voucher: {...proof.voucher, productId: 'another-product'}}, 'conflict'],
  ['wrong unit', {...proof, voucher: {...proof.voucher, unit: 'kg'}}, 'conflict'],
  ['unposted movement', {...proof, movement: {...proof.movement, status: 'draft'}}, 'missing_evidence'],
  ['reversed movement', {...proof, movement: {...proof.movement, reversedAt: '2026-01-01T14:00:00Z'}}, 'missing_evidence'],
  ['cancelled voucher', {...proof, voucher: {...proof.voucher, status: 'cancelled'}}, 'missing_evidence'],
  ['explicitly revoked allocation', {...proof, allocation: {...proof.allocation, reversedAt: '2026-01-01T14:00:00Z'}}, 'missing_evidence'],
  ['missing timezone', {...proof, movement: {...proof.movement, postedAt: '2026-01-01T13:00:00'}}, 'missing_evidence'],
  ['invalid month day', {...proof, movement: {...proof.movement, postedAt: '2026-02-30T13:00:00Z'}}, 'missing_evidence'],
  ['negative allocation', {...proof, allocation: {...proof.allocation, quantity: '-1'}}, 'conflict'],
  ['posted exceeds voucher', {...proof, movement: {...proof.movement, quantity: '3'}}, 'conflict'],
];
for (const [label, evidence, state] of variants) {
  test(label, () => assert.deepEqual(calculate(evidence), noDelivery(state)));
}

test('retains true zero balances and never converts absent delivery evidence to zero', () => {
  const zero = calculate({...proof, ordered: '0', receiptLine: {...proof.receiptLine, received: '0', accepted: '0', rejected: '0'}, allocation: null});
  assert.deepEqual(zero, {state: 'missing_evidence', notReceived: '0', receivedNotAccepted: '0', pendingAcceptance: '0', deliveredToOT: null, acceptedNotDeliveredToOT: null});
  assert.deepEqual(calculate({...proof, voucher: {...proof.voucher, delivered: '6'}, movement: {...proof.movement, quantity: '6'}, allocation: {...proof.allocation, quantity: '6'}}),
    {...linked, deliveredToOT: '6', acceptedNotDeliveredToOT: '0'});
});

test('preserves decimal precision above float range and excludes malformed quantities', () => {
  const evidence = {...proof, ordered: '9007199254740993.000003', receiptLine: {...proof.receiptLine, received: '9007199254740993.000002', accepted: '9007199254740993.000001', rejected: '0.000001'}, voucher: {...proof.voucher, delivered: '0.000001'}, movement: {...proof.movement, quantity: '0.000001'}, allocation: {...proof.allocation, quantity: '0.000001'}};
  assert.deepEqual(calculate(evidence), {state: 'linked', notReceived: '0.000001', receivedNotAccepted: '0.000001', pendingAcceptance: '0.000002', deliveredToOT: '0.000001', acceptedNotDeliveredToOT: '9007199254740993'});
  for (const invalid of [0.1, Number.MAX_SAFE_INTEGER + 1, '1e-6', '0.0000001', null]) {
    const f = calculate({...proof, ordered: invalid});
    assert.equal(f.state, 'conflict');
    assert.equal(f.notReceived, null);
  }
});

test('checks submillisecond order across timezones without truncation', () => {
  const timedReceipt = {...receipt, received_at: '2026-01-01T12:00:00.000002Z'};
  const timedMovement = postedAt => ({...proof, movement: {...proof.movement, postedAt}});
  assert.deepEqual(projectOperationalSample(row, timedReceipt, timedMovement('2026-01-01T09:00:00.000001-03:00')).handoff, noDelivery('conflict'));
  assert.deepEqual(projectOperationalSample(row, timedReceipt, timedMovement('2026-01-01T09:00:00.000003-03:00')).handoff, linked);
});
