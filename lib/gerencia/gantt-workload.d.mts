import type {PerformanceTask} from './gantt-management-performance.mjs';
export type Workload={id:string;name:string;total:number;active:number;overdue:number;blocked:number;dueToday:number;done:number};
export function workloadByAssignee(tasks:PerformanceTask[],day:string):Workload[];
