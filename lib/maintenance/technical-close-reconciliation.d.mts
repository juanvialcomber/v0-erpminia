export type ReconciliationAction='attach_meter'|'validate_meter'|'resolve_time'|'finalize_cost'|'assign_cost_center'|'mark_meter_unavailable';
export const RECONCILIATION_EVENTS:string[];
export function parseTechnicalCloseAction(body:unknown):null|{action:ReconciliationAction;requestId:string;closeEventId:string;payload:Record<string,unknown>};
export type TechnicalCloseState={
 closeEventId:string;closedAt:string;closedBy:string;meterValidated:boolean;meterUnavailable:boolean;pendingSchedule:boolean;
 attachment:null|{eventId:string;actorId:string;readingId:string;meterHours:number;recordedAt:string};
 validatedMeter:null|Record<string,unknown>;
 timeSegments:Array<{eventId:string;start:string|null;end:string|null;observedSeconds:number|null;decision:null|Record<string,unknown>}>;
 costFinalized:null|Record<string,unknown>;
};
export function technicalCloseState(close:any,previous:any,events:any[],flags?:{hasMeter?:boolean;pendingSchedule?:boolean}):TechnicalCloseState|null;
export function verifiedDurationSeconds(value:string):number|null;
