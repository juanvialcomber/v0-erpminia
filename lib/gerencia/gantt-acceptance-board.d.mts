import type {AcceptanceState} from './gantt-acceptance-followup.mjs';
export const acceptanceBoardLabels:Readonly<Record<AcceptanceState,string>>;
export const acceptanceBoardSteps:Readonly<Record<AcceptanceState,string>>;
export function collectGanttAcceptanceCoverage<R extends {unit_key:string}>(units:readonly {key:string}[],results:Array<PromiseSettledResult<{data:R[]|null;error:unknown}>>):{reviews:R[];unavailableUnitKeys:string[]};
export function acceptanceAreaFromQuery(units:readonly {key:string}[],values:unknown):string|null;
export function acceptanceAgendaCsv(rows:readonly {
  unit:{name:string};state:AcceptanceState;due:string|null;pastPlanEnd:boolean;review:{evidence_reference:string|null}|null;
}[],day:string|null):string|null;
