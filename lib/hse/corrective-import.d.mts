type State = 'planned' | 'in_progress' | 'completed' | 'cancelled';
interface Row { ncId: string; ncNumber: string; actionDescription: string; scheduledCompletionDate: string; priority: string; status: State | null | undefined }
interface Payload { nc_id: string; action_description: string; priority: string; scheduled_completion_date: string | null; status?: State }
export function readCorrectiveImportStatus(value: unknown): State | null | undefined;
export function importCorrectiveRows(rows: Row[], io: {
  resolveNc: (row: Row) => string;
  loadExisting: (ncId: string) => Promise<unknown>;
  save: (payload: Payload, id?: string) => Promise<unknown>;
}): Promise<{created: number; updated: number; failed: number; firstError: string | undefined}>;
