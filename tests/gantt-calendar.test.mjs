import test from 'node:test'
import assert from 'node:assert/strict'
import { ganttCalendar } from '../lib/gerencia/gantt-calendar.mjs'

const units = [
  { key: 'a', startsOn: '2026-12-30', endsOn: '2027-01-04', gates: [{ state: 'blocked' }] },
  { key: 'b', startsOn: '2027-01-04', endsOn: '2027-01-04', gates: [] },
]

test('weekly axis crosses New Year and includes the last day and single-day tasks', () => {
  const { weeks, rows, todayPercent } = ganttCalendar(units, '2027-01-04')
  assert.deepEqual(weeks.map(date => date.toISOString().slice(0, 10)), ['2026-12-28', '2027-01-04'])
  assert.deepEqual(rows.map(row => row.active), [true, true])
  assert.deepEqual(rows.map(row => row.blocked), [true, false])
  assert.equal(rows[0].width, 600 / 14)
  assert.equal(rows[1].width, 100 / 14)
  assert.equal(rows[1].left, 50)
  assert.equal(todayPercent, 750 / 14)
})

test('no phantom current marker or active areas outside the calendar', () => {
  for (const today of ['2026-12-27', '2027-01-11']) {
    const { rows, todayPercent } = ganttCalendar(units, today)
    assert.equal(todayPercent, null)
    assert.ok(rows.every(row => !row.active))
  }
})

test('an empty milestone plan has no calendar or current marker', () => {
  assert.deepEqual(ganttCalendar([], '2026-12-17'), { weeks: [], rows: [], todayPercent: null })
})
