// The exact open-case count belongs to the same scoped query as its bounded rows.
export function summarizeReviewQueue(total, rows) {
  if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(rows) || rows.length !== Math.min(total, 100) || new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Incomplete review queue');
  return {pending: total, loaded: rows.length, mismatches: rows.filter(row => row.kind === 'inventory_mismatch').length, negativeStock: rows.filter(row => row.kind === 'negative_stock').length, missingIdentityVisible: rows.filter(row => !row.productId && row.entityType !== 'external_source').length, externalSourceVisible: rows.filter(row => row.entityType === 'external_source').length};
}

export function reconciliationView(summary, unavailable) {
  if (unavailable || !summary || !Number.isSafeInteger(summary.pending) || summary.pending < 0) return {pending: null, status:'unavailable'};
  return {pending:summary.pending,status:summary.pending === 0 ? 'clear' : 'pending'};
}
