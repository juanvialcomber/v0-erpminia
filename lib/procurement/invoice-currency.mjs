export function isInvoiceCurrency(value) {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value) && value !== 'XXX';
}

// Require the code read from the actual invoice, not a default or the UI's OC value.
export function confirmedInvoiceCurrency(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return isInvoiceCurrency(code) ? code : null;
}

export const INVOICE_CURRENCY_REQUIRED = 'Indica la moneda que figura en el documento original. MOTIL no asigna CLP por defecto.';
export const INVOICE_CURRENCY_MISMATCH = 'La moneda de la factura no coincide con una moneda válida de la OC. Revisa el documento y la OC antes de continuar.';
