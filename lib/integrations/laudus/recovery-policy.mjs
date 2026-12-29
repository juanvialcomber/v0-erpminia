export const COOLDOWN_MINUTES=30;
export const STALE_RUNNING_MINUTES=30;
export const RECOVERY_DOMAIN_ORDER=['products','waybills','bank_statements','accounting_entries','procurement','suppliers'];
export const RECOVERABLE_DOMAINS=new Set(RECOVERABLE_DOMAIN_ORDER);
export function cooldownElapsed(lastFailureAt,now=Date.now()){
 if(!lastFailureAt)return true;
 const ts=new Date(lastFailureAt).getTime();
 if(!Number.isFinite(ts))return true;
 return now-ts>=COOLDOWN_MINUTES*60*1000;
}
export function runningIsStale(lastStartedAt,now=Date.now()){
 if(!lastStartedAt)return true;
 const ts=new Date(lastStartedAt).getTime();
 if(!Number.isFinite(ts))return true;
 return now-ts>=STALE_RUNNING_MINUTES*60*1000;
}
export function nextDueOverdue(nextDueAt,now=Date.now()){
 if(!nextDueAt)return false;
 const ts=new Date(nextDueAt).getTime();
 if(!Number.isFinite(ts))return false;
 return ts<=now;
}
// Core degraded rows in production are overdue by freshness (next_due_at in the past)
// after budget-guard skips: they have consecutive_failures=0 and last_failure_at null/old.
// Recover them too, while preserving cooldown for genuine failures and stale-running guard.
export function needsLaudusRecovery(row,now=Date.now()){
 const status=String(row?.health_status||'').trim().toLowerCase();
 if(!RECOVERABLE_DOMAINS.has(String(row?.domain||'')))return false;
 if(status==='running')return runningIsStale(row.last_started_at,now);
 if(status==='broken')return cooldownElapsed(row.last_failure_at,now);
 if(!['degraded','unknown'].includes(status))return false;
 const failedBefore=Number(row.consecutive_failures||0)>0;
 const overdue=nextDueOverdue(row.next_due_at,now);
 if(!failedBefore&&!overdue)return false;
 return cooldownElapsed(row.last_failure_at,now);
}
