export function isInvoiceCurrency(value: unknown): value is string;
export function confirmedInvoiceCurrency(value: unknown): string | null;
export const INVOICE_CURRENCY_REQUIRED: string;
export const INVOICE_CURRENCY_MISMATCH: string;
