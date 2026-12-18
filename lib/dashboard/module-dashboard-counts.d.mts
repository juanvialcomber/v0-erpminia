export const MODULE_DASHBOARD_LIMIT:number;
export const PURCHASE_DASHBOARD_STAGES:readonly ['draft','submitted','quoted'];
export const WORK_ORDER_DASHBOARD_STAGES:readonly ['planned','open','in_progress'];
export const STOCK_COUNT_DASHBOARD_STAGES:readonly ['pending','approved_for_opening','recount_required'];
export function countDashboardStates<T extends {id:string},S extends string>(
  result:{error:unknown;count:number|null;data:T[]|null},stages:readonly S[],
  readState:(row:T)=>unknown,isTestRecord?:(row:T)=>boolean
):{total:number;counts:Record<S,number>}|null;
export function hasExplicitDashboardTestTag(...values:unknown[]):boolean;
