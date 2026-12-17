const day = 86400000
const ordinal = iso => Date.parse(iso + 'T00:00:00Z') / day

/** Keep the same Monday-based axis when filtering the rows.
 * @param {{key:string, startsOn:string, endsOn:string, gates:{state:string}[]}[]} units
 * @param {string} today
 */
export function ganttCalendar(units, today) {
  if (!units.length) return { weeks: [], rows: [], todayPercent: null }
  const first = Math.min(...units.map(unit => ordinal(unit.startsOn)))
  const last = Math.max(...units.map(unit => ordinal(unit.endsOn)))
  const monday = first - (first + 3) % 7
  const days = Math.ceil((last - monday + 1) / 7) * 7
  const offset = ordinal(today) - monday
  return {
    weeks: Array.from({ length: days / 7 }, (_, i) => new Date((monday + i * 7) * day)),
    todayPercent: offset >= 0 && offset < days ? (offset + 0.5) * 100 / days : null,
    rows: units.map(unit => ({
      key: unit.key,
      active: unit.startsOn <= today && today <= unit.endsOn,
      blocked: unit.gates.some(gate => gate.state === 'blocked'),
      left: (ordinal(unit.startsOn) - monday) * 100 / days,
      width: (ordinal(unit.endsOn) - ordinal(unit.startsOn) + 1) * 100 / days,
    })),
  }
}

/** @param {Date[]} weeks @param {string} scale */
export function calendarColumns(weeks, scale) {
  const columns = []
  for (const monday of weeks) {
    if (scale === 'Semana') {
      columns.push({ date: monday, days: 7 })
      continue
    }
    for (let i = 0; i < 7; i++) {
      const date = new Date(monday.getTime() + i * day)
      const previous = columns.at(-1)
      if (scale === 'Mes' && previous && date.getUTCDate() !== 1) previous.days++
      else columns.push({ date, days: 1 })
    }
  }
  return columns
}

/** Estimated at close of the indicated Chilean day. */
export function plannedPercent(start, end, today) {
  const fraction = (ordinal(today) - ordinal(start) + 1) / (ordinal(end) - ordinal(start) + 1)
  return Math.round(100 * Math.max(0, Math.min(1, fraction)))
}

/** API returns most recent review first. Null history means unavailable. */
export function milestoneState(item, reviews, today) {
  const review = reviews?.find(entry => entry.work_item_key === item.key)
  const due = review?.due_on ?? item.endsOn
  const closed = review?.decision === 'accepted'
  const status = reviews == null ? 'Sin verificar' : closed ? 'Cerrado'
    : review?.decision === 'changes_requested' ? 'Con correcciones'
      : item.state === 'blocked' ? 'Bloqueado' : 'Pendiente'
  return { due, closed, status, overdue: reviews != null && !closed && due < today }
}

/** Semicolon-delimited CSV for Spanish-language spreadsheets. */
export function reportCsv(rows) {
  const cell = value => {
    const text = String(value ?? '')
    const prefix = /^\s*[=+@-]/.test(text) ? "'" : ''
    return '"' + prefix + text.replaceAll('"', '""') + '"'
  }
  return '\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\r\n') + '\r\n'
}
