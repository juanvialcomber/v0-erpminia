/**
 * Aggregate operational procurement by canonical intake request, never by joins
 * or amounts. Missing/truncated/conflicting evidence must not turn into zeros.
 * @param {Array<{intake_request_id?: string|null, pipeline_status?: string|null}>|null} rows
 * @param {number|null} count
 * @param {unknown} error
 */
export function summarizeGanttPurchases(rows, count, error) {
  const unavailable = { state: 'unavailable', total: null, stages: [] };
  if (error || !Array.isArray(rows) || count !== rows.length || rows.length > 500) return unavailable;
  /** @type {Map<string,string>} */
  const requests = new Map();
  for (const row of rows) {
    if (!row.intake_request_id || !row.pipeline_status) return { ...unavailable, state: 'conflict' };
    const previous = requests.get(row.intake_request_id);
    if (previous && previous !== row.pipeline_status) return { ...unavailable, state: 'conflict' };
    requests.set(row.intake_request_id, row.pipeline_status);
  }
  /** @type {Map<string,number>} */
  const counts = new Map();
  for (const status of requests.values()) counts.set(status, (counts.get(status) ?? 0) + 1);
  return { state: 'available', total: requests.size, stages: Array.from(counts, ([status, count]) => ({ status, count })).sort((a,b) => a.status.localeCompare(b.status)) };
}

/**
 * A source cutoff proves which period is available, not that the current day
 * was closed or the plan was accepted.
 * @param {Array<{source_file:string|null,period_start:string|null,period_end:string|null}>|null} rows
 * @param {unknown} error
 */
export function summarizeGanttSource(rows, error) {
  const empty = { file: null, start: null, end: null };
  if (error || !Array.isArray(rows)) return { state: 'unavailable', ...empty };
  if (!rows.length) return { state: 'missing', ...empty };
  const first = rows[0];
  if (!first.source_file || !first.period_start || !first.period_end || first.period_start > first.period_end ||
      (rows.length > 1 && rows[1].period_end === first.period_end)) return { state: 'conflict', ...empty };
  return { state: 'available', file: first.source_file, start: first.period_start, end: first.period_end };
}

/** @param {string|undefined|null} level */
export function canReadGanttEvidence(level) {
  return level === 'ED' || level === 'LEC';
}
