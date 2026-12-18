import { isInvoiceCurrency } from '../procurement/invoice-currency.mjs';

const stages = {
  correction: { label: 'Corregir factura rechazada', owner: 'Compras', detail: 'Vincula el documento corregido a la factura rechazada; no la registres dos veces.' },
  exception: { label: 'Resolver diferencia documental', owner: 'Compras', detail: 'Revisa que la factura, el proveedor, la moneda y las líneas correspondan a la misma OC.' },
  receipt: { label: 'Falta recepción aceptada', owner: 'Bodega o área receptora', detail: 'Confirma solo lo recibido. Si es un servicio, pide conformidad al responsable; no lo registres como entrada de stock.' },
  unverified: { label: 'Verificar respaldo', owner: 'Compras', detail: 'La lectura no permite acreditar la coincidencia. No avances a pago.' },
  approval: { label: 'Pendiente de aprobación', owner: 'Compras', detail: 'La OC, la recepción y la factura coinciden. Todavía requiere aprobación humana; no es un pago efectuado.' },
};

export function buildMotilPaymentHandoff(invoices, matches, openExceptions) {
  const orderByInvoice = new Map(invoices.map(row => [row.id,row.order_id]));
  const replaced = new Set(invoices.filter(row=>row.status!=='rejected'&&row.replaces_invoice_id&&orderByInvoice.get(row.replaces_invoice_id)===row.order_id)
    .map(row=>row.replaces_invoice_id));
  const comparisons = new Map();
  for (const match of matches) comparisons.set(match.invoice_id, comparisons.has(match.invoice_id) ? null : match);
  const exceptions = new Map();
  for (const item of openExceptions) {
    if (item.status === 'open') exceptions.set(item.invoice_id, [...(exceptions.get(item.invoice_id) || []),item.exception_type]);
  }
  return invoices.flatMap(invoice => {
    if (['approved','cancelled','void'].includes(invoice.status) ||
      (invoice.status==='rejected'&&replaced.has(invoice.id)) || /^UAT-/i.test(String(invoice.invoice_number ?? '').trim())) return [];
    const match = comparisons.get(invoice.id);
    const exact = match?.order_id === invoice.order_id ? match : null;
    const issues = exceptions.get(invoice.id) || [];
    let stage = 'unverified';
    if (invoice.status === 'rejected') stage = 'correction';
    else if (issues.some(type => type !== 'missing_receipt') ||
      ['supplier_mismatch','currency_mismatch','amount_mismatch','no_lines','exception'].includes(exact?.match_status)) stage = 'exception';
    else if (exact?.match_status === 'pending_receipt' && Number(exact.pending_receipt_line_count) > 0) stage = 'receipt';
    else if (exact?.match_status === 'matched' && invoice.status === 'matched' && isInvoiceCurrency(exact.currency) && !issues.length &&
      Number(exact.line_count) > 0 && Number(exact.matched_line_count) === Number(exact.line_count)) stage = 'approval';
    return [{ invoiceId:invoice.id, invoiceNumber:invoice.invoice_number, orderNumber:exact?.order_number ?? null, stage, ...stages[stage] }];
  }).sort((a,b)=>Object.keys(stages).indexOf(a.stage)-Object.keys(stages).indexOf(b.stage)||a.invoiceId.localeCompare(b.invoiceId));
}
