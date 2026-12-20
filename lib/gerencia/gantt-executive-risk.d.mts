import type {ManagementPerformance} from './gantt-management-performance.mjs';
import type {PersistentEscalation} from './gantt-persistent-escalation.mjs';
import type {RecurrencePeriod} from './gantt-recurring-exceptions.mjs';
export type ExecutiveRiskFlags={commitments:number;today:number;overdue:number;upcoming:number;persistent:number;recurring:number};
export type ExecutiveRisk={
  day:string;activeCount:number;total:ExecutiveRiskFlags;areas:(ExecutiveRiskFlags&{key:string})[];
  recurrence:{from:string;days:number;trackedDays:number};
};
export const executiveRiskTargets:Record<Exclude<keyof ExecutiveRiskFlags,'commitments'>,string>;
export function buildExecutiveRisk(
  performance:Pick<ManagementPerformance,'day'|'summary'|'correctivePriority'|'queue'|'riskQueue'>,
  persistentEscalations:PersistentEscalation[],recurringExceptions:RecurrencePeriod[],
):ExecutiveRisk;
