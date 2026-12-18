export const RPR_DOSSIER_LINK: string;
export const RPR_CASE_CODE: 'RPR_F55';
export const RPR_LAUDUS_KEYS: Readonly<{ invoiceId: '49312'; folio: '55'; orderId: '29503' }>;
export type RprLaudusTrace =
  | { state: 'unavailable' | 'unverified' }
  | { state: 'linked'; invoiceId: '49312'; folio: '55'; orderId: '29503'; originCount: number };
export function rprLaudusTrace(
  invoice: { error?: unknown; data?: { external_id?: unknown; doc_number?: unknown } | null },
  origins: { error?: unknown; count?: number | null },
): RprLaudusTrace;
