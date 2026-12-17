import { isCalendarDate } from './stock-reconciliation.mjs'

export function operationDay(search) {
  const dates = new URLSearchParams(search).getAll('date')
  return dates.length === 1 && isCalendarDate(dates[0]) ? dates[0] : ''
}

/** @param {string} date @param {'minas'|'planta-metalurgia'|'transporte-mineral'} area */
export function operationLink(date, area) {
  const path = '/dashboard/produccion/' + area
  return isCalendarDate(date) ? path + '?date=' + date : path
}

/** @template {{operationDate:string|null,status:string}} T
 * @param {T[]} items @param {string} date @param {string} scope */
export function shiftCases(items, date, scope) {
  if (scope === 'all') return items
  if (scope === 'unresolved') return items.filter(item => !isCalendarDate(item.operationDate) || item.status === 'missing_identity')
  return items.filter(item => isCalendarDate(date) && item.operationDate === date)
}

export function addReportedTons(sum, value) {
  if (sum == null || typeof value !== 'number' || !Number.isFinite(value)) return null
  return sum + value
}

/** @template {{id:string}} T
 * @param {(start:number,end:number)=>Promise<{data:T[]|null,count:number|null,error:unknown}>} page
 */
export async function movementPages(page) {
  const rows = []
  const ids = new Set()
  let expected = null
  do {
    const {data, count, error} = await page(rows.length, rows.length + 499)
    if (error || !data || count == null || (expected !== null && count !== expected)
      || data.length !== Math.min(500, count - rows.length)) return null
    expected = count
    for (const row of data) {
      if (!row.id || ids.has(row.id)) return null
      ids.add(row.id)
      rows.push(row)
    }
  } while (rows.length < expected)
  return rows
}
