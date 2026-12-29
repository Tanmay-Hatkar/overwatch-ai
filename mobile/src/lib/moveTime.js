/**
 * moveTime.js — the one-tap "Move it" choices on Today (ADR-0053), and taking
 * one back. Pure.
 *
 *   moveOptions()   the choices that make sense for a task right now
 *   movedMessage()  "Moved to 4:15 PM"
 *   undoMove()      the PATCH bodies that put it back
 */
import { dayStart, localDay, repeatLabel } from './dayTasks'
import { blockSpan, clockTime, isSameDay, planToday } from './today'
import { presetTime, tomorrowFor } from './when'

const MS_PER_MINUTE = 60_000
const SHORT_MOVE_MINUTES = 30
// "Later today" is at least this far on, so it never repeats "+30 min".
const LATER_GAP_MINUTES = 60
// Gaps start on the quarter hour.
const LATER_STEP_MINUTES = 15
// Room to leave for something with no length.
const DEFAULT_LENGTH_MINUTES = 30

const addMinutes = (date, minutes) => new Date(date.getTime() + minutes * MS_PER_MINUTE)

function roundUpToStep(date) {
  const step = LATER_STEP_MINUTES * MS_PER_MINUTE
  const midnight = dayStart(localDay(date))
  return new Date(midnight.getTime() + Math.ceil((date - midnight) / step) * step)
}

/**
 * The choices to offer for moving a task, besides picking a time.
 *
 * +30 min counts from the task's time, or from now once that has gone. Later
 * today is the first free gap long enough for it, an hour or more on. Tomorrow
 * keeps its clock time. One that would land past midnight, or change nothing,
 * is left out. A day task (ADR-0049) only changes day: giving it a time would
 * give it a reminder.
 *
 * Args:
 *   commitment: the task to move.
 *   commitments: all the user's commitments, to find a free gap.
 *   events: today's calendar events, likewise.
 *   now: the current time.
 *
 * Returns:
 *   [{ key: 'half' | 'later' | 'tomorrow', label, changes }] in display order;
 *   `changes` is the PATCH body.
 */
export function moveOptions(commitment, { commitments = [], events = [], now = new Date() } = {}) {
  const tomorrow = tomorrowFor(commitment, now)
  if (commitment.due_on) {
    const day = localDay(tomorrow)
    return day === commitment.due_on ? [] : [{ key: 'tomorrow', label: 'Tomorrow', changes: { due_on: day } }]
  }
  const due = commitment.due_at ? new Date(commitment.due_at) : null
  const from = due > now ? due : presetTime('now', now)
  const half = addMinutes(from, SHORT_MOVE_MINUTES)
  const later = nextGap(commitment, commitments, events, now)
  return [
    { key: 'half', label: '+30 min', at: isSameDay(half, due > now ? due : now) ? half : null },
    { key: 'later', label: 'Later today', at: later },
    { key: 'tomorrow', label: 'Tomorrow', at: tomorrow.getTime() === due?.getTime() ? null : tomorrow },
  ]
    .filter((o) => o.at)
    .map(({ key, label, at }) => ({ key, label, changes: { due_at: at.toISOString() } }))
}

/** The first gap left today that fits the task, or null when none ends by midnight. */
function nextGap(commitment, commitments, events, now) {
  const length = commitment.duration_minutes || DEFAULT_LENGTH_MINUTES
  const midnight = presetTime('tomorrow', now)
  midnight.setHours(0, 0, 0, 0)
  const span = blockSpan(commitment)
  const isLaterToday = span && span.start > now && isSameDay(span.start, now)
  let start = roundUpToStep(addMinutes(isLaterToday ? span.start : now, LATER_GAP_MINUTES))
  const others = commitments.filter((c) => c.id !== commitment.id && c.status === 'open')
  // The timeline is sorted by start, so one pass finds the first gap.
  for (const busy of planToday(others, now, events).timeline) {
    const busyEnd = busy.end ?? addMinutes(busy.start, DEFAULT_LENGTH_MINUTES)
    if (busy.start < addMinutes(start, length) && busyEnd > start) start = roundUpToStep(busyEnd)
  }
  return addMinutes(start, length) <= midnight ? start : null
}

/**
 * When a choice puts the task, in words: "4:15 PM", "tomorrow, 9:00 AM",
 * "tomorrow" for a day task.
 *
 * Args:
 *   changes: the PATCH body of a move.
 *   now: the current time.
 */
export function whenLabel(changes, now = new Date()) {
  const at = changes.due_at ? new Date(changes.due_at) : null
  const day = at ?? dayStart(changes.due_on)
  const time = at ? clockTime(at) : null
  if (isSameDay(day, now)) return time ?? 'today'
  const isTomorrow = isSameDay(day, presetTime('tomorrow', now))
  const name = isTomorrow ? 'tomorrow' : day.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
  return time ? `${name}, ${time}` : name
}

/** What to say once a task has moved. */
export function movedMessage(changes, now = new Date()) {
  return `Moved to ${whenLabel(changes, now)}`
}

/**
 * A line to show before moving a repeating task: its later ones move too.
 *
 * Returns:
 *   The line, or null for a one-off.
 */
export function repeatNote(commitment) {
  const repeats = repeatLabel(commitment)
  return repeats ? `Repeats ${repeats}. The next ones follow the new time.` : null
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
