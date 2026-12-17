import type {PerformanceTask} from './gantt-management-performance.mjs';
export type Workload={id:string;name:string;total:number;active:number;overdue:number;blocked:number;dueToday:number;done:number};
export function workloadByAssignee(tasks:PerformanceTask[],day:string):Workload[];
export function overdueCountsByAssignee(queue:readonly {assigneeId?:string|null}[]):Map<string,number>;
export function filterGanttOverdueQueue<T extends {assigneeId?:string|null;level:string}>(
 queue:readonly T[],filter?:{assigneeId?:string|null;level?:string},
):T[];
export function workloadOwnerLabels(rows:readonly Pick<Workload,'id'|'name'>[]):Map<string,string>;
