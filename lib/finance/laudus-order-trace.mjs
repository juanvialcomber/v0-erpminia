export const isLaudusOrderId = value => typeof value === 'string' && /^[1-9]\d{0,23}$/.test(value);

// A document can contain many native trace rows. Count the invoice once;
// keep original guide references at invoice level, never as a MOTIL receipt.
export function assembleLaudusOrderInvoices(orderId, linked, origins, invoices, payments) {
  const headers = new Map(invoices.map(row => [row.id, row]));
  const balances = new Map(payments.map(row => [row.id, row]));
  const exactIds = new Set(linked.filter(row => row.status === 'exact_purchase_order' && row.orderId === orderId && row.invoiceId)
    .map(row => row.invoiceId));

  return [...exactIds].sort().map(id => {
    const invoice = headers.get(id);
    const balance = balances.get(id);
    const rows = origins.filter(row => row.invoiceId === id);
    const guides = new Map();
    const otherOrders = new Set();
    let partialOrigin = false;
    for (const row of rows) {
      if (row.status === 'exact_waybill' && row.guideId) guides.set(row.guideId, { id: row.guideId, number: row.guideNumber });
      if (row.status === 'exact_purchase_order' && row.orderId && row.orderId !== orderId) otherOrders.add(row.orderId);
      if (!['exact_purchase_order', 'exact_waybill'].includes(row.status)) partialOrigin = true;
    }
    const comparable = Boolean(invoice?.currency && balance?.currency === invoice.currency);
    return {
      id,
      number: invoice?.number ?? null,
      issuedAt: invoice?.issuedAt ?? null,
      currency: invoice?.currency ?? null,
      total: invoice?.total ?? null,
      paid: comparable && Number(balance.paymentCount) > 0 ? balance.paid : null,
      outstanding: comparable ? balance.outstanding : null,
      paymentStatus: comparable ? balance.status : null,
      lastPaymentAt: comparable && Number(balance.paymentCount) > 0 ? (balance.lastPaymentAt ?? null) : null,
      guides: [...guides.values()],
      otherOrders: otherOrders.size,
      partialOrigin,
    };
  });
}

export function exactInvoiceOrderIds(invoiceId, origins) {
  if (!isLaudusOrderId(invoiceId)) return [];
  return [...new Set(origins.filter(row => row.invoiceId === invoiceId &&
    row.status === 'exact_purchase_order' && isLaudusOrderId(row.orderId)).map(row => row.orderId))].sort();
}
