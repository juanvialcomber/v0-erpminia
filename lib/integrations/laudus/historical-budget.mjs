// Budget view uses UTC month boundaries. Protect today's remaining scheduled
// work as well as all remaining days. Measured non-backfill demand once core is
// unblocked is ~46 requests/day (stock ~20, core ~16, financial masters ~7 avg,
// suppliers ~3); reserve 55/day plus 200 final calls instead of the optimistic 40.
// In addition, journal_calls_today enforces an exact daily ceiling on the shared
// /accounting/journal/entries/list endpoint across ALL backfill callers
// (hourly cron, stock-daily after() fallback, manual runs and leased runner).
export const DAILY_OPERATIONAL_CALLS=55;
export const MINIMUM_FINAL_RESERVE=200;
export const BACKFILL_DAILY_JOURNAL_LIMIT=66;
export function historicalBackfillBudget(budget,maxPages,now=new Date()){
 const plannedCalls=Number.isSafeInteger(maxPages)&&maxPages>=1&&maxPages<=30?maxPages+1:null; // one possible login
 if(!(now instanceof Date)||!Number.isFinite(now.getTime())||plannedCalls===null)
  return {allowed:false,reason:'budget_unknown',remaining:null,reserve:null,plannedCalls};
 const rawJournal=budget?.journal_calls_today;
 const journalCallsToday=rawJournal===undefined||rawJournal===null?0:(typeof rawJournal==='number'&&Number.isSafeInteger(rawJournal)&&rawJournal>=0?rawJournal:null);
 if(journalCallsToday===null)
  return {allowed:false,reason:'budget_unknown',remaining:null,reserve:null,plannedCalls};
 const daysLeft=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,0)).getUTCDate()-now.getUTCDate()+1;
 const reserve=MINIMUM_FINAL_RESERVE+DAILY_OPERATIONAL_CALLS*daysLeft;
 const raw=budget?.tracked_remaining;
 const remaining=typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>=0?raw:null;
 if(budget?.monthly_remaining_exact!==true||remaining===null)
  return {allowed:false,reason:'budget_not_exact',remaining,reserve,plannedCalls};
 if(remaining-plannedCalls<reserve)
  return {allowed:false,reason:'operational_reserve',remaining,reserve,plannedCalls};
 if(journalCallsToday+plannedCalls>BACKFILL_DAILY_JOURNAL_LIMIT)
  return {allowed:false,reason:'daily_backfill_cap',remaining,reserve,plannedCalls};
 return {allowed:true,reason:null,remaining,reserve,plannedCalls};
}
