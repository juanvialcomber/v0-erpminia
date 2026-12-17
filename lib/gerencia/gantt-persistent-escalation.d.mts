import type {PerformanceEvent,PerformanceTask,ManagementPerformance} from './gantt-management-performance.mjs';
export type PersistentEscalationKind='both'|'overdue'|'blocked';
export type PersistentEscalation={
  id:string;title:string;assignee:string;module:string;overdueDays:number|null;daysUnresolved:number|null;reopenedOn:string|null;blockedDays:number|null;
  blockedSince:string|null;dueDate:string|null;kind:PersistentEscalationKind;
};
export const persistentOverdueDays:number;
export const persistentBlockedDays:number;
export function buildPersistentEscalations(tasks:PerformanceTask[],events:PerformanceEvent[],overdueQueue:ManagementPerformance['queue'],day:string):PersistentEscalation[];
