export type OpeningWorkGroup = 'pending' | 'review' | 'approved';
type WorkRow = { count_state: string; family: string; sku: string; description?: string | null };
export function openingWorkGroup(state: string): OpeningWorkGroup;
export function summarizeOpeningWork(rows: readonly WorkRow[]): Record<OpeningWorkGroup, number>;
export function filterOpeningWork<T extends WorkRow>(rows: readonly T[], filters?: {family?: string; group?: string; query?: string}): T[];
