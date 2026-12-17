import { isCalendarDate } from './production/stock-reconciliation.mjs'
/** @template T @param {T[]} rows @param {string} query @param {(keyof T)[]} fields @returns {T[]} */
export function reviewSearch(rows, query, fields) {
  const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  const q = normalize(query).trim()
  return rows.filter(row => !q || fields.some(field => normalize(row[field]).includes(q)))
}
export function materialNeedsReview(row) {
  return row.stockReconciliationState !== 'aligned' || ['pending','procurement_needed'].includes(row.requirementStatus)
    || (row.reportedInstalledQuantity != null && row.installationReconciliationStatus !== 'reconciled')
}
export function expiryState(value, today) {
  if (!isCalendarDate(value) || !isCalendarDate(today)) return 'unknown'
  const days = Math.round((Date.parse(value) - Date.parse(today)) / 86400000)
  return days < 0 ? 'expired' : days <= 30 ? 'soon' : 'later'
}
export function contractMatches(item, filter) {
  if (filter === 'attention') return Boolean(item.attention_reason)
  if (filter === 'evidence') return !item.has_evidence
  if (filter === 'advance') return item.execution_percentage == null
  if (filter === 'payment') return item.delta_percentage_points > 0
  return true
}
export function invoiceMatches(item, query) {
  return reviewSearch([item], query, ['invoiceExternalId','docNumber','supplierName']).length > 0
}
