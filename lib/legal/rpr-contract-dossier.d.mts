export const RPR_DOSSIER_LINK: string;
export const RPR_CASE_CODE: 'RPR_F55';
export const RPR_LAUDUS_KEYS: Readonly<{ invoiceId: '49312'; folio: '55'; orderId: '29503' }>;
export type RprLaudusTrace =
  | { state: 'unavailable' | 'unverified' }
  | { state: 'linked'; invoiceId: '49312'; folio: '55'; orderId: '29503'; originCount: number };
export function rprLaudusTrace(
  invoice: { error?: unknown; data?: { external_id?: unknown; doc_number?: unknown; supplier_external_id?: unknown } | null },
  origins: { error?: unknown; count?: number | null },
): RprLaudusTrace;
export type RprWorkbookExcerpt = { scope: string; invoice: string; advancePercent: number; retentionPercent: number };
export const RPR_WORKBOOK_SHEET: string;
export function rprWorkbookExcerpt(result: {
  error?: unknown;
  data?: {source_row: number; scope_text?: unknown; advance_fraction?: unknown; invoice_text?: unknown; retention_formula?: unknown}[] | null;
}): RprWorkbookExcerpt | null;
export function rprConformityDraft(trace?: RprLaudusTrace | null): string | null;
export type RprInternalRequest = { id: 'clause' | 'conformity'; label: string; evidence: string; text: string };
export function rprInternalRequests(trace: RprLaudusTrace | null | undefined, workbookVerified: boolean): RprInternalRequest[];
