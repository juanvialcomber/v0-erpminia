export const COOLDOWN_MINUTES:number;
export const STALE_RUNNING_MINUTES:number;
export const RECOVERY_DOMAIN_ORDER:readonly string[];
export const RECOVERABLE_DOMAINS:Set<string>;
export function cooldownElapsed(lastFailureAt:string|null|undefined,now?:number):boolean;
export function runningIsStale(lastStartedAt:string|null|undefined,now?:number):boolean;
export function nextDueOverdue(nextDueAt:string|null|undefined,now?:number):boolean;
export function needsLaudusRecovery(row:{domain?:string|null;health_status?:string|null;last_failure_at?:string|null;last_started_at?:string|null;next_due_at?:string|null;consecutive_failures?:number|null},now?:number):boolean;
