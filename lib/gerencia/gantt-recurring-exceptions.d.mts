import type {PerformanceTask} from './gantt-management-performance.mjs';
export type RecurrenceEntry={
  code:string;module:string;label:string;commitments:number;active:number;
  evidenceDays:string[];firstSeen:string;lastSeen:string;
};
export type RecurrencePeriod={
  days:number;from:string;to:string;trackedDays:number;linkedCommitments:number;
  excludedCommitments:number;recurringTypes:number;entries:RecurrenceEntry[];
};
export const recurrenceWindows:number[];
export function buildRecurringExceptions(tasks:Pick<PerformanceTask,'source_reference'|'created_at'|'status'>[],day:string):RecurrencePeriod[];
