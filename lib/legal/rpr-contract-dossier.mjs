export const RPR_DOSSIER_LINK = '/dashboard/legal/casos/rpr-f55';
export const RPR_CASE_CODE = 'RPR_F55';
export const RPR_LAUDUS_KEYS = Object.freeze({ invoiceId: '49312', folio: '55', orderId: '29503' });

export function rprLaudusTrace(invoice, origins) {
  if (invoice.error || origins.error || !Number.isInteger(origins.count)) {
    return { state: 'unavailable' };
  }
  if (String(invoice.data?.external_id) !== RPR_LAUDUS_KEYS.invoiceId
      || String(invoice.data?.doc_number) !== RPR_LAUDUS_KEYS.folio
      || origins.count <= 0) {
    return { state: 'unverified' };
  }
  return { state: 'linked', ...RPR_LAUDUS_KEYS, originCount: origins.count };
}
