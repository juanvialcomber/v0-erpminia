// Budget view uses UTC month boundaries. Protect today's remaining scheduled
// work as well as all remaining days. 4 stock cuts x (4 reads + 1 login)
// plus the core-daily 20-call plan; the existing 200 reserve covers variability.
// This is an admission policy for historical backfill, not a global quota lock.
export const DAILY_OPERATIONAL_CALLS=40;
export const MINIMUM_FINAL_RESERVE=200;
export function historicalBackfillBudget(budget,maxPages,now=new Date()){
 const plannedCalls=Number.isSafeInteger(maxPages)&&maxPages>=1&&maxPages<=30?maxPages+1:null; // one possible login
 if(!(now instanceof Date)||!Number.isFinite(now.getTime())||plannedCalls===null)
  return {allowed:false,reason:'budget_unknown',remaining:null,reserve:null,plannedCalls};
 const daysLeft=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,0)).getUTCDate()-now.getUTCDate()+1;
 const reserve=MINIMUM_FINAL_RESERVE+DAILY_OPERATIONAL_CALLS*daysLeft;
 const raw=budget?.tracked_remaining;
 const remaining=typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>=0?raw:null;
 if(budget?.monthly_remaining_exact!==true||remaining===null)
  return {allowed:false,reason:'budget_not_exact',remaining,reserve,plannedCalls};
 const allowed=remaining-plannedCalls>=reserve;
 return {allowed,reason:allowed?null:'operational_reserve',remaining,reserve,plannedCalls};
}
