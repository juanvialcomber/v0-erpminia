export type ReceiptEvidenceState='not_verified'|'not_linked'|'recorded_unconfirmed'|'partial'|'recorded_no_pending';
export function isCanonicalPurchaseId(value: unknown): value is string;
export function receiptEvidenceState(coverage: {order_origin?: unknown;receipt_count?:unknown;pending_qty?:unknown;ordered_qty?:unknown;received_qty?:unknown}|null): ReceiptEvidenceState;
