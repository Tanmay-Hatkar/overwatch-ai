/**
 * upcoming.test.js — which days a week has and what lands on them (ADR-0051).
 * Dates are built from local parts, so this holds in any timezone; run it
 * with TZ set (e.g. TZ=Pacific/Auckland) to check another one.
 */
import { describe, it, expect } from '@jest/globals'
import { localDay } from './dayTasks'
import { dailyRoutines, dayTitle, needsDay, planWeek, weekDays } from './upcoming'

// A Wednesday, 2:00 PM. Its week is Dec 28 to Jan 3, across the year end.
const NOW = new Date(2026, 11, 30, 14, 0)
const at = (month, day, h = 9, m = 0) => new Date(month === 1 ? 2027 : 2026, month - 1, day, h, m).toISOString()
const task = (id, fields) => ({ id, text: id, status: 'open', due_at: null, due_on: null, recurrence: 'none', ...fields })
const keys = (days) => days.map((d) => d.key)
const rowsOf = (days, key) => (days.find((d) => d.key === key)?.rows ?? []).map((r) => `${r.kind}:${r.commitment?.id ?? r.block?.commitment.id ?? r.event?.id ?? r.entry.event.id}`)

describe('weekDays', () => {
  it('runs Monday to Sunday for last, this and next week', () => {
    const ends = [-1, 0, 1].map((w) => [weekDays(w, NOW)[0], weekDays(w, NOW)[6]].map(localDay))
    expect(ends).toEqual([['2026-12-21', '2026-12-27'], ['2026-12-28', '2027-01-03'], ['2027-01-04', '2027-01-10']])
  })

  it.each([
    ['Monday at midnight', new Date(2026, 11, 28, 0, 0)],
    ['Sunday a minute before midnight', new Date(2027, 0, 3, 23, 59)],
  ])('keeps the same week on %s', (_, now) => {
    expect(localDay(weekDays(0, now)[0])).toBe('2026-12-28')
  })

  // The clocks change in March and October or November in most zones that change them.
  it('gives seven different days, each from midnight, all year round', () => {
    for (let week = 0; week < 53; week++) {
      const days = weekDays(0, new Date(2026, 0, 5 + week * 7, 12))
      expect(new Set(days.map(localDay)).size).toBe(7)
      expect(days.map((d) => d.getDay())).toEqual([1, 2, 3, 4, 5, 6, 0])
    }
  })
})

describe('planWeek', () => {
  it('puts tasks on their own local day at both edges of the week', () => {
    const list = [
      task('sun-late', { due_at: at(12, 27, 23, 59) }),
      task('mon-first', { due_at: at(12, 28, 0, 0) }),
      task('sun-last', { due_at: at(1, 3, 23, 59) }),
      task('next-mon', { due_at: at(1, 4, 0, 0) }),
      task('day-sun', { due_on: '2026-12-27' }),
      task('day-mon', { due_on: '2026-12-28' }),
    ]
    expect(rowsOf(planWeek(list, -1, NOW), '2026-12-27')).toEqual(['block:sun-late', 'todo:day-sun'])
    expect(keys(planWeek(list, 0, NOW))).toEqual(['2026-12-28', '2027-01-03'])
    expect(rowsOf(planWeek(list, 0, NOW), '2026-12-28')).toEqual(['block:mon-first', 'todo:day-mon'])
    expect(rowsOf(planWeek(list, 1, NOW), '2027-01-04')).toEqual(['block:next-mon'])
  })

  it('leaves out empty days, dropped tasks, and anything before last week or after next', () => {
    const list = [
      task('dropped', { due_at: at(12, 29), status: 'abandoned' }),
      task('old', { due_at: at(12, 20) }),
      task('far', { due_on: '2027-01-11' }),
      task('someday'),
    ]
    for (const week of [-1, 0, 1]) expect(planWeek(list, week, NOW)).toEqual([])
  })

  it('sorts by time, with the day’s untimed tasks last, and marks what slipped', () => {
    const list = [
      task('untimed', { due_on: '2026-12-29' }),
      task('late', { due_at: at(12, 29, 17) }),
      task('early', { due_at: at(12, 29, 8), status: 'done' }),
    ]
    const [day] = planWeek(list, 0, NOW)
    expect(day).toMatchObject({ isPast: true, isToday: false })
    expect(day.rows.map((r) => r.key)).toEqual(['early', 'late', 'untimed'])
    expect(day.rows.map((r) => r.block?.phase ?? r.phase)).toEqual(['past', 'past', 'past'])
  })

  it('shows calendar events on today only', () => {
    const events = [
      { id: 'e1', title: 'Dentist', start_at: at(12, 30, 16), end_at: at(12, 30, 17), all_day: false },
      { id: 'e2', title: 'Holiday', start_at: '2026-12-30T00:00:00Z', end_at: '2026-12-30T23:59:59Z', all_day: true },
    ]
    const days = planWeek([task('t', { due_at: at(12, 31) })], 0, NOW, events)
    expect(keys(days)).toEqual(['2026-12-30', '2026-12-31'])
    expect(rowsOf(days, '2026-12-30')).toEqual(['all-day:e2', 'event:e1'])
  })

  it('repeats an open weekly task on later weeks at its clock time, never on past days', () => {
    const list = [task('review', { due_at: at(12, 25, 16, 30), recurrence: 'weekly' })] // a Friday that slipped
    expect(rowsOf(planWeek(list, -1, NOW), '2026-12-25')).toEqual(['block:review'])
    for (const [week, key] of [[0, '2027-01-01'], [1, '2027-01-08']]) {
      const [day] = planWeek(list, week, NOW)
      expect([day.key, day.rows[0].kind, day.rows[0].start.getHours()]).toEqual([key, 'repeat', 16])
    }
    const missedMonday = [task('sync', { due_on: '2026-12-21', recurrence: 'weekly' })]
    expect(planWeek(missedMonday, 0, NOW)).toEqual([])
  })

  it('shows an every-N-days task as done where it was last done, and open on its next day', () => {
    const list = [task('acme', { due_on: '2027-01-02', recurrence: 'every_n_days', repeat_every_days: 4, last_done_on: '2026-12-29' })]
    const days = planWeek(list, 0, NOW)
    expect(rowsOf(days, '2026-12-29')).toEqual(['was-done:acme'])
    expect(rowsOf(days, '2027-01-02')).toEqual(['todo:acme'])
  })

  it('shows a weekly task as done where it was last done, but not a daily one', () => {
    const done = { due_at: at(12, 30, 9), last_done_on: '2026-12-23' }
    const wasDone = (recurrence) =>
      planWeek([task('x', { ...done, recurrence })], -1, NOW).flatMap((d) => d.rows.map((r) => `${d.key} ${r.kind}`))
    expect(wasDone('weekly')).toEqual(['2026-12-23 was-done'])
    expect(wasDone('daily')).toEqual([])
  })

  it('shows a finished task with no day on the day it was finished', () => {
    const list = [task('flights', { status: 'done', updated_at: at(12, 24, 22) })]
    expect(rowsOf(planWeek(list, -1, NOW), '2026-12-24')).toEqual(['todo:flights'])
  })
})

describe('needsDay, dailyRoutines and dayTitle', () => {
  it('lists open tasks with no day, but not day tasks or daily ones', () => {
    const list = [
      task('loose'),
      task('follow-up', { due_on: '2026-12-31' }),
      task('timed', { due_at: at(12, 31) }),
      task('finished', { status: 'done' }),
      task('stretch', { recurrence: 'daily' }),
    ]
    expect(needsDay(list).map((c) => c.id)).toEqual(['loose'])
    expect(dailyRoutines(list).map((c) => c.id)).toEqual(['stretch'])
  })

  it('names the days around today, across the year end', () => {
    const newYearsEve = new Date(2026, 11, 31, 23, 59)
    expect([30, 31, 32].map((d) => dayTitle(new Date(2026, 11, d), newYearsEve))).toEqual(['Yesterday', 'Today', 'Tomorrow'])
    expect(dayTitle(new Date(2027, 0, 4), newYearsEve)).toBe('Monday')
  })
})
