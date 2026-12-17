import type {ExecutiveRisk} from './gantt-executive-risk.mjs';
import type {AssignmentChange,ManagementPerformance,PerformanceEvent,PerformanceTask,Verification} from './gantt-management-performance.mjs';
import type {PersistentEscalation} from './gantt-persistent-escalation.mjs';
import type {RecurrencePeriod} from './gantt-recurring-exceptions.mjs';
export type GanttSnapshot=ManagementPerformance&{persistentEscalations:PersistentEscalation[];recurringExceptions:RecurrencePeriod[];executiveRisk:ExecutiveRisk};
export type GanttSnapshotInput={tasks:PerformanceTask[];events:PerformanceEvent[];receipts:Verification[];
  day:string;reviewer:string;verificationAvailable:boolean;schedule:AssignmentChange[]};
export function buildGanttOperationalSnapshot(input:GanttSnapshotInput):GanttSnapshot;
