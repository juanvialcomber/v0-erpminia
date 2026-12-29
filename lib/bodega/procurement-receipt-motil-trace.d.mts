export const RECEIPT_TRACE_STATUSES: readonly string[];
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
  isTestSource: boolean;
  bookReferenceQuantity: string | null;
  bookReferenceLineCount: number;
  status: string;
  action: string;
};
export function buildProcurementReceiptMotilTrace(
  lines?: Array<Record<string, unknown>>,
  bookRows?: Array<Record<string, unknown>>,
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
