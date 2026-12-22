import type { WorkOrderSupport } from './work-order-support.mjs';
export type WorkOrderPersonHours = {
  rows: Array<{ id: string; name: string; role: 'responsible' | 'support' | 'labor'; hours: number | null; pending: boolean; source: 'labor' | 'missing' | 'reported' }>;
  total: number;
  pending: number;
  hasHours: boolean;
};
export function parseWorkOrderSupportHours(input: unknown): number | null;
export function summarizeWorkOrderPersonHours(input: {
  responsibleId?: string | null; responsibleName?: string | null; actualHours?: number | string | null;
  support: WorkOrderSupport[];
  labor: Array<{ id?: string; technician_id?: string | null; technician_name?: string | null; ended_at?: string | null; hours?: number | string | null }>;
}): WorkOrderPersonHours;
