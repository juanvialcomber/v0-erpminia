export const MOTIL_OT_DELIVERY_EMPTY: Readonly<{ quantity: string; lineCount: number; invalidLineCount: number }>;
export type MotilOtDeliverySummaryEntry = { quantity: string; lineCount: number; invalidLineCount: number };
export type MotilOtDeliverySummaryMap = Record<string, MotilOtDeliverySummaryEntry>;

export function motilOtDeliveryKey(workOrderId: string, canonicalProductId: string): string;
export function summarizeMotilOtDeliveries(rows?: Array<{ work_order_id?: string; canonical_product_id?: string; delivered?: string | null }>): MotilOtDeliverySummaryMap;
export function motilOtDeliveryFor(summary: MotilOtDeliverySummaryMap | null | undefined, workOrderId: string, canonicalProductId: string): MotilOtDeliverySummaryEntry;
export function motilDeliveryExceedsRequired(delivered: string | null, required: number | string): boolean;
