export const DAILY_OPERATIONAL_CALLS:number;
export const MINIMUM_FINAL_RESERVE:number;
export function historicalBackfillBudget(budget:{tracked_remaining?:unknown;monthly_remaining_exact?:unknown}|null|undefined,maxPages:number,now?:Date):{allowed:boolean;reason:'budget_unknown'|'budget_not_exact'|'operational_reserve'|null;remaining:number|null;reserve:number|null;plannedCalls:number|null};
