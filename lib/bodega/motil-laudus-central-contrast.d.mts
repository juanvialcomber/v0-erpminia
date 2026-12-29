export const CONTRAST_TOLERANCE: number;
export const CONTRAST_STATES: readonly string[];

export function buildMotilLaudusContrast(input?: {
  openedRows?: any[];
  mappingRows?: any[];
  stockRows?: any[];
  bookRows?: any[];
  bookComplete?: boolean;
  tolerance?: number;
}): {
  items: Array<Record<string, any>>;
  summary: Record<string, number>;
  laudusSourceDateTo: string | null;
  laudusSyncedAt: string | null;
};

export function filterContrastItems(
  items: Array<Record<string, any>>,
  options?: { state?: string; q?: string },
): Array<Record<string, any>>;
