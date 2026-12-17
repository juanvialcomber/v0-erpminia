export type EarlyWarningReason='due_today'|'blocked'|'not_started'|'high_priority'|'no_status_change'|'recent_postponement';
export type EarlyWarningLevel='attention'|'watch';
type WarningFields={id:string;title:string;module:string;assignee:string;status:string};
export type EarlyWarningInput=WarningFields&{dueDate:string|null;priority:string;lastStatusChangeDay?:string;lastPostponedDay?:string};
export type EarlyWarning=WarningFields&{dueDate:string;daysToDue:number;reasons:EarlyWarningReason[];level:EarlyWarningLevel};
export const earlyWarningWindow:number;
export function buildEarlyWarningQueue(rows:EarlyWarningInput[],day:string):EarlyWarning[];
