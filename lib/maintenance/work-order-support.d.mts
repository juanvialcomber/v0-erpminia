export type WorkOrderSupport = { person_id: string; full_name: string; worked_hours?: number };
export const MAX_WORK_ORDER_SUPPORT: number;
export function isWorkOrderSupportId(id: unknown): id is string;
export function readWorkOrderSupport(value: unknown): WorkOrderSupport[];
export function changeWorkOrderSupport(value: unknown, responsibleId: string | null | undefined, action: 'add_support' | 'remove_support' | 'set_support_hours', personId: unknown, personName?: string | null, hours?: unknown):
  | { ok: false; error: string }
  | { ok: true; changed: boolean; roster: WorkOrderSupport[] };
