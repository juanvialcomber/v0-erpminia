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
