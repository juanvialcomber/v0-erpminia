import test from 'node:test'
import assert from 'node:assert/strict'
import { calendarColumns, ganttCalendar, milestoneState, plannedPercent, reportCsv } from '../lib/gerencia/gantt-calendar.mjs'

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


test('month and day zoom preserve elapsed days across years and leap days', () => {
  const weeks = ganttCalendar(units, '2027-01-01').weeks
  assert.deepEqual(calendarColumns(weeks, 'Mes').map(c => c.days), [4, 10])
  assert.equal(calendarColumns(weeks, 'Día').length, 14)
  assert.deepEqual(calendarColumns(weeks, 'Semana').map(c => c.days), [7, 7])
  assert.deepEqual(calendarColumns([new Date('2024-02-26')], 'Mes').map(c => c.days), [4, 3])
})

test('planned percentages use inclusive days and stay within bounds', () => {
  const plan = day => plannedPercent('2026-12-14', '2026-12-25', day)
  assert.deepEqual(['2026-12-13', '2026-12-19', '2026-12-26'].map(plan), [0, 50, 100])
  assert.equal(plannedPercent('2026-12-14', '2026-12-14', '2026-12-14'), 100)
})

test('unavailable history never implies lateness or closure', () => {
  assert.equal(milestoneState(units[0], null, '2027-01-05').overdue, false)
  assert.equal(milestoneState(units[0], [], '2027-01-05').overdue, true)
  const closed = { work_item_key: 'a', decision: 'accepted', due_on: '2027-01-04' }
  const revised = { ...closed, decision: 'changes_requested', due_on: '2027-01-08' }
  assert.equal(milestoneState(units[0], [closed], '2027-01-09').overdue, false)
  assert.equal(milestoneState(units[0], [revised, closed], '2027-01-08').overdue, false)
  assert.equal(milestoneState(units[0], [revised, closed], '2027-01-09').overdue, true)
})

test('CSV protects formulas, quotes, accents and embedded separators', () => {
  assert.equal(reportCsv([['Área; "Mina"', ' =A1', null]]), '\uFEFF"Área; ""Mina""";"\' =A1";""\r\n')
})
