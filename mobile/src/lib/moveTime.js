/**
 * moveTime.js — the one-tap "Move it" choices on Today (ADR-0053). Pure. What
 * a move says and how it is undone are in moveDay.js, shared with Upcoming.
 *
 *   moveOptions()   the choices that make sense for a task right now
 *   repeatNote()    what to say first about a repeating one
 */
import { repeatLabel } from './dayTasks'
import { moveChanges } from './moveDay'
import { blockSpan, isSameDay, planToday } from './today'
import { addDays } from './upcoming'
import { presetTime } from './when'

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
  const midnight = addDays(date, 0)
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
  const tomorrow = { key: 'tomorrow', label: 'Tomorrow', changes: moveChanges(commitment, addDays(now, 1), now) }
  if (commitment.due_on) return tomorrow.changes.due_on === commitment.due_on ? [] : [tomorrow]
  const due = commitment.due_at ? new Date(commitment.due_at) : null
  const isAhead = due > now
  const half = addMinutes(isAhead ? due : presetTime('now', now), SHORT_MOVE_MINUTES)
  const later = nextGap(commitment, commitments, events, now)
  const options = []
  if (isSameDay(half, isAhead ? due : now)) options.push(timed('half', '+30 min', half))
  if (later) options.push(timed('later', 'Later today', later))
  if (Date.parse(tomorrow.changes.due_at) !== due?.getTime()) options.push(tomorrow)
  return options
}

const timed = (key, label, at) => ({ key, label, changes: { due_at: at.toISOString() } })

/** The first gap left today that fits the task, or null when none ends by midnight. */
function nextGap(commitment, commitments, events, now) {
  const length = commitment.duration_minutes || DEFAULT_LENGTH_MINUTES
  const midnight = addDays(now, 1)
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
 * A line to show before moving a repeating task: its later ones move too.
 *
 * Returns:
 *   The line, or null for a one-off.
 */
export function repeatNote(commitment) {
  const repeats = repeatLabel(commitment)
  return repeats ? `Repeats ${repeats}. The next ones follow the new time.` : null
}
