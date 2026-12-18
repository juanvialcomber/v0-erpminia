import { RPR_LAUDUS_KEYS } from './rpr-contract-dossier.mjs';

// The workbook displays this cell with "$", not an explicit currency code.
// Compare numerically under a stated CLP assumption; never return amounts.
function readDecimal(value) {
  if (typeof value !== 'string') return null;
  const parts=/^(\d{1,18})(?:\.(\d{1,15}))?$/.exec(value.trim());
  return parts ? { whole: BigInt(parts[1]), fraction: parts[2] ?? '' } : null;
}

export function rprRetentionIndication(trace, excerpt, workbookAmount, balance) {
  if (trace?.state !== 'linked' || trace.invoiceId !== RPR_LAUDUS_KEYS.invoiceId
      || trace.folio !== RPR_LAUDUS_KEYS.folio || trace.orderId !== RPR_LAUDUS_KEYS.orderId
      || !excerpt || balance.error || !balance.data) return 'unavailable';
  const row=balance.data;
  if (String(row.purchase_invoice_external_id) !== RPR_LAUDUS_KEYS.invoiceId
      || row.currency !== 'CLP' || row.payment_status !== 'partially_paid') return 'unavailable';
  const retention=readDecimal(workbookAmount);
  const outstanding=readDecimal(row.outstanding);
  if (!retention || !outstanding || /[1-9]/.test(outstanding.fraction) || outstanding.whole <= BigInt(0)) return 'unavailable';
  const rounded=retention.whole + (retention.fraction[0] >= '5' ? BigInt(1) : BigInt(0));
  if (rounded <= BigInt(0)) return 'unavailable';
  return rounded === outstanding.whole ? 'matches' : 'differs';
}
