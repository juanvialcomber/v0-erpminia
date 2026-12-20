// One bounded source sample and its exact count. Never infer cross-source links.
/**
 * @template T
 * @param {{count:number|null,data:T[]|null,error:{message:string}|null}} page
 * @param {(row:T)=>boolean} matches
 */
export function readEvidenceSample(page, matches) {
  if (page.error || typeof page.count !== 'number' || !Number.isSafeInteger(page.count) || page.count < 0 || !Array.isArray(page.data)) {
    throw new Error('Unconfirmed evidence coverage');
  }
  if (page.data.length !== Math.min(page.count, 1) || page.data.some(row => !matches(row))) {
    throw new Error('Inconsistent evidence sample');
  }
  return { count: page.count, row: page.data[0] ?? null };
}
const SCALE = 1_000_000n;
const exactQuantity = value => {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) value = String(value);
  if (typeof value !== 'string' || !/^\d{1,24}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(6, '0'));
};
const quantityText = value => {
  const whole = String(value / SCALE);
  const fraction = String(value % SCALE).padStart(6, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
};
const evidenceRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasIdentity = value => typeof value === 'string' && value.length > 0 && value.trim() === value;
const sameIdentity = (left, right) => hasIdentity(left) && left === right;

// Compare independently posted records without rounding sub-millisecond timestamps.
function instantMicros(value) {
  if (typeof value !== 'string') return null;
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts || parts[3] === '-00:00') return null;
  const utc = Date.parse(`${parts[1]}Z`);
  const seconds = Date.parse(`${parts[1]}${parts[3]}`);
  if (!Number.isFinite(seconds) || !Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 19) !== parts[1]) return null;
  return BigInt(seconds) * 1_000n + BigInt((parts[2] ?? '').padEnd(6, '0'));
}

// One explicitly allocated voucher movement. No joins by SKU, no inferred stock changes.
function projectWorkOrderHandoff(receipt, proof) {
  const empty = {notReceived: null, receivedNotAccepted: null, pendingAcceptance: null, deliveredToOT: null, acceptedNotDeliveredToOT: null};
  const withoutReceipt = state => ({state, ...empty});
  if (!receipt || !evidenceRecord(proof) || !evidenceRecord(proof.receiptLine)) return withoutReceipt('missing_evidence');
  const {receiptLine: line, voucher, movement, allocation, workOrderId, productId, unit} = proof;
  if (!sameIdentity(line.receiptId, receipt.id) || !hasIdentity(line.id)) return withoutReceipt('conflict');
  const [ordered, received, accepted, rejected] = [proof.ordered, line.received, line.accepted, line.rejected].map(exactQuantity);
  if ([ordered, received, accepted, rejected].includes(null) || received > ordered || accepted + rejected > received) return withoutReceipt('conflict');
  const facts = {...empty, notReceived: quantityText(ordered - received), receivedNotAccepted: quantityText(received - accepted), pendingAcceptance: quantityText(ordered - accepted)};
  const incomplete = state => ({state, ...facts});
  if (![voucher, movement, allocation].every(evidenceRecord) || voucher.status !== 'delivered'
    || (movement.status !== undefined && movement.status !== 'posted')
    || movement.reversedAt != null || voucher.cancelledAt != null || allocation.reversedAt != null) return incomplete('missing_evidence');
  if (!sameIdentity(workOrderId, voucher.workOrderId) || !sameIdentity(workOrderId, movement.workOrderId)
    || !sameIdentity(productId, voucher.productId) || !sameIdentity(unit, voucher.unit)
    || !sameIdentity(voucher.id, movement.voucherLineId) || !sameIdentity(voucher.id, allocation.voucherLineId)
    || !sameIdentity(movement.id, allocation.movementId) || !sameIdentity(line.id, allocation.receiptLineId)) return incomplete('conflict');
  const receivedAt = instantMicros(receipt.received_at);
  const postedAt = instantMicros(movement.postedAt);
  if (receivedAt === null || postedAt === null) return incomplete('missing_evidence');
  const [delivered, posted, allocated] = [voucher.delivered, movement.quantity, allocation.quantity].map(exactQuantity);
  if (postedAt < receivedAt || [delivered, posted, allocated].includes(null)
    || allocated === 0n || allocated > accepted || allocated > posted || posted > delivered) return incomplete('conflict');
  return {...facts, state: 'linked', deliveredToOT: quantityText(allocated), acceptedNotDeliveredToOT: quantityText(accepted - allocated)};
}

/** @param {{invoice_id:string,invoice_number:string|null,order_id:string|null,order_number:string|null,match_status:string,exception_line_count:number|null,pending_receipt_line_count:number|null}} row
 * @param {{id:string,order_id:string,receipt_number:string|null,received_at:string|null}|null} receipt
 * @param {unknown} [handoffProof] Explicit receipt, voucher, posted movement and allocation for one work order. */
export function projectOperationalSample(row, receipt, handoffProof) {
  if (!row.invoice_id || (receipt && (!receipt.id || !row.order_id || receipt.order_id !== row.order_id))) {
    throw new Error('Inconsistent operational identity');
  }
  return {
    invoiceId: row.invoice_id, invoiceNumber: row.invoice_number, orderId: row.order_id, orderNumber: row.order_number,
    status: row.match_status, exceptionLines: row.exception_line_count, pendingReceiptLines: row.pending_receipt_line_count,
    receipt: receipt ? { id: receipt.id, number: receipt.receipt_number, receivedAt: receipt.received_at } : null,
    receiptEvidence: !row.order_id ? 'order_missing' : receipt ? 'recorded_for_order' : 'not_found',
    paymentLinkage: 'not_verified',
    ...(handoffProof === undefined ? {} : {handoff: projectWorkOrderHandoff(receipt, handoffProof)}),
  };
}
/** @param {{purchase_invoice_external_id:string,doc_number:string|null,payment_status:string,currency:string|null}} row */
export function projectLaudusSample(row) {
  if (!row.purchase_invoice_external_id) throw new Error('Missing source invoice identity');
  return {
    sourceInvoiceId: row.purchase_invoice_external_id, documentNumber: row.doc_number, status: row.payment_status,
    currency: row.currency, isCreditAdjustment: row.payment_status === 'credit_adjustment',
    operationalLinkage: 'not_verified',
  };
}
