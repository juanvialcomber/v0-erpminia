import type { RprLaudusTrace, RprWorkbookExcerpt } from './rpr-contract-dossier.mjs';
export type RprRetentionIndication = 'matches' | 'differs' | 'unavailable';
export function rprRetentionIndication(
  trace: RprLaudusTrace | null,
  excerpt: RprWorkbookExcerpt | null,
  workbookAmount: unknown,
  balance: {
    error?: unknown;
    data?: { purchase_invoice_external_id?: unknown; currency?: unknown; outstanding?: unknown; payment_status?: unknown } | null;
  },
): RprRetentionIndication;
