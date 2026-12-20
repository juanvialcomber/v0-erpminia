export const isCanonicalPurchaseId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

const quantity = value => {
  if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value)>Number.MAX_SAFE_INTEGER)) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value);
  return /^\d{1,30}(\.\d{1,12})?$/.test(text) ? /[1-9]/.test(text) : null;
};

export function receiptEvidenceState(coverage) {
  if (!coverage || coverage.order_origin !== 'motil_native') return 'not_verified';
  const count=String(coverage.receipt_count ?? '');
  if (!/^\d{1,10}$/.test(count)) return 'not_verified';
  if (!/[1-9]/.test(count)) return 'not_linked';
  const pending=quantity(coverage.pending_qty), ordered=quantity(coverage.ordered_qty), received=quantity(coverage.received_qty);
  if (ordered !== true || received !== true || pending === null) return 'recorded_unconfirmed';
  return pending ? 'partial' : 'recorded_no_pending';
}
