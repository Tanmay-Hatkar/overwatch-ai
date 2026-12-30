/**
 * moveDay.js — moving a task to another day from Upcoming (ADR-0051), and
 * naming and taking back a move from there or from Today (moveTime.js). Pure.
 *
 *   moveChanges()  the PATCH body that moves a task to a day
 *   whenLabel()    "tomorrow, 9:00 AM"
 *   movedMessage() "Moved to tomorrow, 9:00 AM"
 *   undoMove()     the PATCH bodies that put it back
 *
 * What a move does follows what the app does elsewhere: a day task (a
 * follow-up, ADR-0049) changes day and gets no time, so it still never buzzes;
 * a timed task keeps its clock time; a task with neither gets 9 AM, as "Move
 * to tomorrow" in the evening reflection gives it, so it still has a reminder.
 */
import { addDays, dayTitle } from './upcoming'
import { dayStart, localDay } from './dayTasks'
import { clockTime, isSameDay } from './today'
import { defaultWhen, presetTime, tomorrowFor } from './when'

/**
 * What to send to move a task to a day.
 *
 * Args:
 *   commitment: the task as it is.
 *   day: a Date on the day to move it to; today or later.
 *   now: the current time.
 *
 * Returns:
 *   { due_on } for a day task, else { due_at }. Moved to today when its time
 *   has already gone, it takes the next slot today, or the next 5-minute mark
 *   late in the evening.
 */
export function moveChanges(commitment, day, now = new Date()) {
  if (commitment.due_on) return { due_on: localDay(day) }
  const clock = tomorrowFor(commitment, now)
  const at = addDays(day, 0)
  at.setHours(clock.getHours(), clock.getMinutes(), 0, 0)
  return { due_at: (at > now ? at : nextToday(now)).toISOString() }
}

/** The next slot left today, or the next 5-minute mark once they have all gone; after `now`, never past midnight. */
function nextToday(now) {
  const slot = presetTime(defaultWhen(now), now)
  if (isSameDay(slot, now)) return slot
  const soon = presetTime('now', new Date(now.getTime() + 60_000))
  if (isSameDay(soon, now)) return soon
  const last = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59)
  if (last <= now) last.setSeconds(59, 999)
  return last
}

/** When a move puts a task, in words: the day, and its time if it has one. */
export function whenLabel(changes, now = new Date()) {
  const at = changes.due_at ? new Date(changes.due_at) : null
  const day = at ?? dayStart(changes.due_on)
  const named = dayTitle(day, now)
  const isNear = named === 'Today' || named === 'Tomorrow'
  const label = isNear ? named.toLowerCase() : day.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
  return at ? `${label}, ${clockTime(at)}` : label
}

/**
 * What to say once a task has moved: where to, and that a weekly one now
 * repeats on another weekday, when it does.
 */
export function movedMessage(before, changes, now = new Date()) {
  const day = changes.due_at ? new Date(changes.due_at) : dayStart(changes.due_on)
  const moved = `Moved to ${whenLabel(changes, now)}`
  const from = before.due_at ? new Date(before.due_at) : dayStart(before.due_on)
  if (before.recurrence !== 'weekly' || !from || from.getDay() === day.getDay()) return moved
  return `${moved}. It now repeats on ${day.toLocaleDateString([], { weekday: 'long' })}s`
}

/**
 * What to send, in order, to put a moved task back exactly as it was. The
 * server drops a reminder's wording when the time changes, so that goes back
 * too. Clearing a time also clears the length and guard, so for a task that
 * had no time those need a second request.
 *
 * Args:
 *   before: the task before it moved.
 *
 * Returns:
 *   One or two PATCH bodies.
 */
export function undoMove(before) {
  if (before.due_on) return [{ due_on: before.due_on }]
  const phrase = before.reminder_phrase ? { reminder_phrase: before.reminder_phrase } : {}
  if (before.due_at) return [{ due_at: before.due_at, ...phrase }]
  const extras = {}
  if (before.duration_minutes) extras.duration_minutes = before.duration_minutes
  if (before.focus) extras.focus = true
  return [{ due_at: null, ...phrase }, ...(Object.keys(extras).length ? [extras] : [])]
}
