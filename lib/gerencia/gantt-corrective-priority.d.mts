import type {EarlyWarning,EarlyWarningInput,EarlyWarningReason} from './gantt-early-warning.mjs';
export type CorrectiveTier='today'|'review'|'followup';
export type CorrectiveReason='overdue'|'due_today'|'due_soon'|'no_deadline'|'scheduled'|'blocked'|'priority_urgent'|'priority_high'|Extract<EarlyWarningReason,'not_started'|'no_status_change'|'recent_postponement'>;
export type CorrectiveNext='unblock'|'recovery'|'set_deadline'|'start'|'check_progress';
export type CorrectivePriority=EarlyWarningInput&{days:number|null;tier:CorrectiveTier;reasons:CorrectiveReason[];next:CorrectiveNext};
export function rankCorrectiveActions(rows:EarlyWarningInput[],day:string,riskQueue?:EarlyWarning[],escalations?:{id:string;level:string}[]):CorrectivePriority[];
