export const RECEIPT_TRACE_STATUSES: readonly string[];
export function bookRowMatchesReceiptRef(row: Record<string, any>, targetRef: string): boolean;
export function bookRowMatchesReceiptGroup(row: Record<string, any>, group: { receiptId: string; receiptNumber: string }): boolean;
export type ReceiptTraceItem = {
  key: string;
  receiptId: string;
  receiptNumber: string;
  receivedAt: string | null;
  productId: string;
  sku: string | null;
  productName: string | null;
  unit: string | null;
  acceptedQuantity: string | null;
  acceptedLineCount: number;
  lineIds: Array<string | undefined>;
  recommendedReference: string;
  inPilotStock: boolean;
  openingCountId: string | null;
  openingCountedAt: string | null;
  openingOpenedAt: string | null;
  openingCountedQuantity: string | null;
  isTestSource: boolean;
  bookReferenceQuantity: string | null;
  bookReferenceLineCount: number;
  bookReceiptIdLineCount: number;
  status: string;
  action: string;
};
export function buildProcurementReceiptMotilTrace(
  lines?: Array<Record<string, any>>,
  bookRows?: Array<Record<string, any>>,
): {
  items: ReceiptTraceItem[];
  summary: {
    totalGroups: number;
    pendingOperationalCount: number;
    recordedExactCount: number;
    mismatchCount: number;
    reviewCount: number;
    testCount: number;
  };
};
