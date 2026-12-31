/**
 * upcoming.js — pure helpers behind the Upcoming screen (ADR-0051): what is on
 * each day of last week, this week and next week. Weeks run Monday to Sunday
 * on the phone's own clock, as weekly goals do (ADR-0026).
 *
 *   weekDays()        the seven days of a week, as local midnights
 *   planWeek()        the days of a week with something on them, in order
 *   dailyRoutines()   open tasks that repeat every day
 *   dailyLine()       those in one line
 *   needsDay()        open tasks with no day at all
 *   dayTitle()        "Today", "Tomorrow", "Yesterday" or "Monday"
 *
 * A finished weekly or every-N-days task has moved on to its next day;
 * `last_done_on` (ADR-0052) says where it was last done, so that day shows it as
 * done. Only the latest finish is kept. Daily ones are named once instead, so
 * theirs is left out.
 */
import { isAlarm } from './kinds'
import { dayStart, localDay } from './dayTasks'
import { blockPhase, blockSpan, clockTime, isSameDay, planToday } from './today'

/** The switch's weeks, as offsets from this week. */
export const WEEKS = [
  { value: -1, label: 'Last week' },
  { value: 0, label: 'This week' },
  { value: 1, label: 'Next week' },
]

/** Local midnight `days` after `date`'s day (a day is not always 24 hours). */
export function addDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

/**
 * The days of a week, Monday first.
 *
 * Args:
 *   offset: weeks from the current one (-1 last week, 1 next week).
 *   now: the current time.
 *
 * Returns:
 *   Seven Dates, each a local midnight.
 */
export function weekDays(offset, now = new Date()) {
  const monday = addDays(now, -((now.getDay() + 6) % 7) + offset * 7)
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

/**
 * The day a commitment belongs to: the day of its time, its own day, or for a
 * finished one that had neither, the day it was finished.
 *
 * Returns:
 *   A Date (local midnight), or null when it has no day.
 */
export function dayOf(commitment) {
  if (commitment.due_at) return addDays(new Date(commitment.due_at), 0)
  if (commitment.due_on) return dayStart(commitment.due_on)
  if (commitment.status === 'done' && commitment.updated_at) return addDays(new Date(commitment.updated_at), 0)
  return null
}

/**
 * What is planned on each day of a week. Days with nothing are left out.
 *
 * Rows are, in order: all-day calendar events, then timed blocks and events
 * by start time, then tasks with no time. Each has a stable `key` and a `kind`:
 *   'all-day'   { event }                a calendar event for the whole day
 *   'event'     { entry }                a timed calendar event
 *   'block'     { block }                a timed task, as planToday() makes it
 *   'todo'      { commitment, phase }    a task for the day with no time
 *   'repeat'    { commitment, start }    a later turn of a weekly task; `start`
 *                                        is null when it has no time
 *   'was-done'  { commitment }           a weekly or every-N-days task last done that day
 *
 * Args:
 *   commitments: from GET /commitments.
 *   offset: weeks from the current one.
 *   now: the current time.
 *   events: today's calendar events; they only ever appear on today.
 *
 * Returns:
 *   [{ key: 'YYYY-MM-DD', date, isPast, isToday, rows }], in day order.
 */
export function planWeek(commitments, offset, now = new Date(), events = []) {
  return weekDays(offset, now)
    .map((date) => {
      const isToday = isSameDay(date, now)
      const isPast = !isToday && date < now
      return { key: localDay(date), date, isPast, isToday, rows: dayRows(commitments, date, isPast, now, isToday ? events : []) }
    })
    .filter((day) => day.rows.length > 0)
}

function dayRows(commitments, date, isPast, now, events) {
  const calendar = planToday([], now, events)
  const allDay = calendar.allDay.map((event) => ({ key: `event:${event.id}`, kind: 'all-day', event }))
  const timed = calendar.timeline.map((entry) => ({ key: `event:${entry.event.id}`, kind: 'event', entry, at: entry.start }))
  const untimed = []
  for (const c of commitments) {
    if (c.recurrence !== 'daily' && c.last_done_on === localDay(date)) untimed.push({ key: `${c.id}:done`, kind: 'was-done', commitment: c })
    if (c.status !== 'open' && c.status !== 'done') continue
    const day = dayOf(c)
    if (day && isSameDay(day, date)) addOwnDay(c, isPast, now, timed, untimed)
    else if (day && !isPast && repeatsWeeklyOn(c, day, date)) addRepeat(c, date, timed, untimed)
  }
  return [...allDay, ...timed.sort((a, b) => a.at - b.at), ...untimed]
}

function addOwnDay(commitment, isPast, now, timed, untimed) {
  const span = blockSpan(commitment)
  if (!span) {
    untimed.push({ key: commitment.id, kind: 'todo', commitment, phase: isPast ? 'past' : 'later' })
    return
  }
  const block = { commitment, ...span, phase: blockPhase(span, now) }
  timed.push({ key: commitment.id, kind: 'block', block, at: span.start })
}

function addRepeat(commitment, date, timed, untimed) {
  const row = { key: `${commitment.id}:repeat`, kind: 'repeat', commitment, start: null }
  if (!commitment.due_at) {
    untimed.push(row)
    return
  }
  const first = new Date(commitment.due_at)
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), first.getHours(), first.getMinutes())
  timed.push({ ...row, start, at: start })
}

function repeatsWeeklyOn(commitment, day, date) {
  return commitment.status === 'open' && commitment.recurrence === 'weekly' && date > day && date.getDay() === day.getDay()
}

/**
 * Open tasks that repeat every day. They would fill every day of every week,
 * so the screen names them once instead.
 */
export function dailyRoutines(commitments) {
  return commitments.filter((c) => c.status === 'open' && c.recurrence === 'daily')
}

/** "Every day: Meditate · Wake up (alarm, 6:30 AM)", for the tasks from dailyRoutines(). */
export function dailyLine(routines) {
  const name = (c) => (isAlarm(c) ? `${c.text} (alarm, ${clockTime(new Date(c.due_at))})` : c.text)
  return `Every day: ${routines.map(name).join(' · ')}`
}

/** Open tasks with neither a time nor a day, in API order; daily routines have no need of one. */
export function needsDay(commitments) {
  return commitments.filter((c) => c.status === 'open' && !c.due_at && !c.due_on && c.recurrence !== 'daily')
}

/** How a day is headed: "Today", "Tomorrow", "Yesterday", or its weekday. */
export function dayTitle(date, now = new Date()) {
  if (isSameDay(date, now)) return 'Today'
  if (isSameDay(date, addDays(now, 1))) return 'Tomorrow'
  if (isSameDay(date, addDays(now, -1))) return 'Yesterday'
  return date.toLocaleDateString([], { weekday: 'long' })
}
