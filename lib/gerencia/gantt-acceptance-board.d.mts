import type {AcceptanceState} from './gantt-acceptance-followup.mjs';
export const acceptanceBoardLabels:Readonly<Record<AcceptanceState,string>>;
export const acceptanceBoardSteps:Readonly<Record<AcceptanceState,string>>;
export function collectGanttAcceptanceCoverage<R extends {unit_key:string}>(units:readonly {key:string}[],results:Array<PromiseSettledResult<{data:R[]|null;error:unknown}>>):{reviews:R[];unavailableUnitKeys:string[]};
export function acceptanceAreaFromQuery(units:readonly {key:string}[],values:unknown):string|null;
type Gate={key:string;state:string};
type Source={key:string;state:string};
type ScopedStatus={state:string};
export function agendaOperationalSources(evidence?:null|{reviewAreas?:readonly Source[]; minas?:null|{stock?:ScopedStatus;statistics?:ScopedStatus;program?:ScopedStatus}; compras?:ScopedStatus|null; planta?:ScopedStatus|null; finanzas?:ScopedStatus|null}):Source[];
export const reviewSourceLabels:Readonly<Record<'available'|'partial'|'unavailable'|'restricted'|'missing'|'conflict'|'documentary_link'|'assay_link'|'unknown',string>>;
export function acceptancePreparation(gates:readonly Gate[]|undefined,sourceState?:string):{
  sourceLabel:string;planLabel:string;outstanding:number|null;nextLabel:string|null;nextState:string|null;
};
export function acceptanceAgendaCsv(rows:readonly {
  unit:{name:string;key:string;gates?:readonly Gate[]};state:AcceptanceState;due:string|null;pastPlanEnd:boolean;review:{evidence_reference:string|null}|null;
}[],day:string|null,sourceAreas?:readonly Source[]):string|null;
