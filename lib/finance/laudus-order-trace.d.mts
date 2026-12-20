export type Origin = {invoiceId: string; orderId: string | null; guideId: string | null; guideNumber: string | null; status: string};
export type SourceInvoice = {id: string; number: string | null; issuedAt: string | null; currency: string | null; total: string | null};
export type SourcePayment = {id: string; currency: string | null; paid: string | null; outstanding: string | null; paymentCount: number | string | null; status: string | null; lastPaymentAt: string | null};
export type LaudusTraceInvoice = SourceInvoice & {
  paid: string | null; outstanding: string | null; paymentStatus: string | null; lastPaymentAt: string | null;
  guides: {id: string; number: string | null}[]; otherOrders: number; partialOrigin: boolean;
};
export function isLaudusOrderId(value: unknown): value is string;
export function assembleLaudusOrderInvoices(orderId: string, linked: Origin[], origins: Origin[], invoices: SourceInvoice[], payments: SourcePayment[]): LaudusTraceInvoice[];
export function exactInvoiceOrderIds(invoiceId: string, origins: Origin[]): string[];
