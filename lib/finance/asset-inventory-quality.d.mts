export type InventoryAsset = {
  id: string; is_active: boolean | null; asset_code: string | null; name: string | null;
  location: string | null; cost_center_code: string | null; acquisition_date: string | null;
  acquisition_cost: number | string | null;
};
export type InventoryFinancialRow = {
  id: string | number; canonical_asset_id: string | null; net_book_value: number | string | null;
  economic_identity_conflict: boolean | null;
};
export type InventoryQuality = {
  summary: {
    activeAssets: number; missingLocation: number; missingCostCenter: number; missingAcquisitionDate: number;
    missingCanonicalCost: number; singleUnflagged: number; conflicts: number; noFinancialLink: number;
    backedBookValue: number; rowsToReview: number;
  };
  financial: { sourceRows: number; linkedRows: number; unlinkedRows: number; inactiveRows: number; danglingRows: number } | null;
  rows: Array<{
    assetId: string; code: string | null; name: string | null; location: string | null; costCenter: string | null;
    financeStatus: string; bookValue: number | null; issues: string[];
  }>;
};
export function buildAssetInventoryQuality(assets: InventoryAsset[], financialRows: InventoryFinancialRow[], sourceAvailable: boolean): InventoryQuality;
export function readInventoryPages<T>(makeQuery: (start: number, end: number) => PromiseLike<{data: T[] | null; error: unknown; count: number | null}>, pageSize?: number, maxRows?: number): Promise<T[]>;
