// These projections consume existing module records, never Gantt commitments.
// Do not convert a truncated read, duplicate identity or unknown state to a zero.
export const MODULE_DASHBOARD_LIMIT = 500;
export const PURCHASE_DASHBOARD_STAGES = Object.freeze(['draft','submitted','quoted']);
export const WORK_ORDER_DASHBOARD_STAGES = Object.freeze(['planned','open','in_progress']);
export const STOCK_COUNT_DASHBOARD_STAGES = Object.freeze(['pending','approved_for_opening','recount_required']);

export function countDashboardStates(result, stages, readState, isTestRecord = () => false) {
  if (!result || result.error || !Array.isArray(result.data) ||
    result.data.length !== result.count || result.data.length > MODULE_DASHBOARD_LIMIT) return null;

  const counts = Object.fromEntries(stages.map(stage => [stage, 0]));
  const ids = new Set();
  for (const row of result.data) {
    if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id)) return null;
    ids.add(row.id);
    if (isTestRecord(row)) continue;
    const state = readState(row);
    if (!Object.hasOwn(counts,state)) return null;
    counts[state]++;
  }
  return {total:Object.values(counts).reduce((sum,count)=>sum+count,0),counts};
}

export function hasExplicitDashboardTestTag(...values) {
  return values.some(value => typeof value === 'string' &&
    /(?:^|\s)(?:uat|mock|demo|qa)(?=$|[\s:_–—-])|(?:^|\s)test(?=[:_-])|\[(?:uat|mock|demo|qa|test)\]|\((?:uat|mock|demo|qa|test)\)/i.test(value.trim()));
}
