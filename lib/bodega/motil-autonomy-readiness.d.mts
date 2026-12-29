export const AUTONOMY_STATUSES: readonly string[];
export type MotilAutonomyItem = {
  canonicalProductId: string;
  stockId: string | null;
  productCode: string;
  productName: string;
  unitOfMeasure: string | null;
  openedAt: string | null;
  motilOnHand: string | null;
  motilReserved: string | null;
  bookSum: string | null;
  bookDifference: string | null;
  bookLineCount: number;
  hasOpening: boolean;
  uniqueStockOk: boolean;
  balancesValid: boolean;
  bookConsistent: boolean;
  pendingQueueCount: number;
  pendingQueueQuantity: string | null;
  laudusOnHand: number | null;
  laudusState: 'aligned' | 'diverged' | 'not_in_laudus_002';
  laudusSkuCount: number;
  status: 'ready_autonomous' | 'book_out_of_sync' | 'pending_reconciliation' | 'verification_unstable';
};
export function buildMotilAutonomyReadiness(input?: {
  pilotRows?: Array<Record<string, any>>;
  stockRows?: Array<Record<string, any>>;
  bookRows?: Array<Record<string, any>>;
  queueRows?: Array<Record<string, any>>;
  mappingRows?: Array<Record<string, any>>;
  laudusStocks?: Array<Record<string, any>>;
}): {
  summary: {
    openedCount: number;
    readyCount: number;
    bookOutOfSyncCount: number;
    verificationUnstableCount: number;
    materialsWithPendingQueueCount: number;
    readyAndLaudusAlignedCount: number;
    readyButLaudusDiffersCount: number;
    laudusAlignedCount: number;
    laudusDivergedCount: number;
    notInLaudusCount: number;
  };
  items: MotilAutonomyItem[];
  source: { laudusSourceDateTo: string | null; laudusSyncedAt: string | null };
};

export function summarizeMotilAutonomyItems(items?: Array<Record<string, any>>): { items: MotilAutonomyItem[]; summary: ReturnType<typeof buildMotilAutonomyReadiness>['summary'] };
