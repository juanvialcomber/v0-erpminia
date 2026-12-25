import type {AcceptanceState} from './gantt-acceptance-followup.mjs';
export const acceptanceBoardLabels:Readonly<Record<AcceptanceState,string>>;
export const acceptanceBoardSteps:Readonly<Record<AcceptanceState,string>>;
export function collectGanttAcceptanceCoverage<R extends {unit_key:string}>(units:readonly {key:string}[],results:Array<PromiseSettledResult<{data:R[]|null;error:unknown}>>):{reviews:R[];unavailableUnitKeys:string[]};
export function acceptanceAreaFromQuery(units:readonly {key:string}[],values:unknown):string|null;
type Gate={key:string;state:string};
type Source={key:string;state:string};
type ScopedStatus={state:string};
export function agendaOperationalSources(evidence?:null|{reviewAreas?:readonly Source[]; minas?:null|{stock?:ScopedStatus;statistics?:ScopedStatus;program?:ScopedStatus}; compras?:ScopedStatus|null; planta?:ScopedStatus|null; finanzas?:ScopedStatus|null}):Source[]|null;
export const reviewSourceLabels:Readonly<Record<'available'|'partial'|'unavailable'|'restricted'|'missing'|'conflict'|'unknown',string>>;
export type OperationalSourceState=keyof typeof reviewSourceLabels;
export type OperationalSourceCoverage={total:number;available:number;partial:number;unavailable:number;restricted:number;missing:number;conflict:number;unknown:number};
export function operationalSourceState(sources:readonly Source[]|null|undefined,key:string):OperationalSourceState;
export function summarizeOperationalSourceCoverage(units:readonly {key:string}[],sources:readonly Source[]|null|undefined):OperationalSourceCoverage|null;
export function acceptancePreparation(gates:readonly Gate[]|undefined,sourceState?:string):{
  sourceLabel:string;planLabel:string;outstanding:number|null;nextLabel:string|null;nextState:string|null;
};
export function acceptanceAgendaCsv(rows:readonly {
  unit:{name:string;key:string;gates?:readonly Gate[]};state:AcceptanceState;due:string|null;pastPlanEnd:boolean;review:{evidence_reference:string|null}|null;
}[],day:string|null,sourceAreas?:readonly Source[]|null):string|null;

export function acceptanceReviewCapability(enabled:readonly string[]|null,reviewable:readonly string[],key:string):{canReview:boolean;label:string};
