import type {MinasPlantaPeriod} from './minas-planta-period.mjs';
export const MIN_SCENARIO_DAYS:number;
export type MonthEndRow={
  label:string;unit:'TMS'|'TMH'|null;method:'reported_cumulative'|'paired_shifts';
  status:'missing'|'unknown_basis'|'closed'|'past_cut'|'short_sample'|'scenario';
  rate:number|null;estimate:number|null;
};
export type MonthEndScenario={
  start:string;through:string;end:string;asOf:string;
  elapsedDays:number;totalDays:number;remainingDays:number;daysAfterCut:number;
  state:'closed'|'past_cut'|'open';rows:MonthEndRow[];
};
export function monthEndScenario(report:MinasPlantaPeriod|null,today:string):MonthEndScenario|null;
