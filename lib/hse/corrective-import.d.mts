type State = 'planned' | 'in_progress' | 'completed' | 'cancelled';
interface Row { ncId: string; ncNumber: string; actionDescription: string; scheduledCompletionDate: string; actualCompletionDate: string; priority: string; status: State | null | undefined }
interface Payload { nc_id: string; action_description: string; priority: string; scheduled_completion_date: string | null; status?: State; actual_completion_date?: string }
export function readCorrectiveImportStatus(value: unknown): State | null | undefined;
export function importCorrectiveRows(rows: Row[], io: {
  resolveNc: (row: Row) => string;
  loadExisting: (ncId: string) => Promise<unknown>;
  save: (payload: Payload, id?: string) => Promise<unknown>;
}): Promise<{created: number; updated: number; failed: number; unchanged: number; firstError: string | undefined; issues: Array<{row: number | null; message: string}>}>;
