/**
 * today.js — pure helpers behind the Today screen (ADR-0028).
 *
 * Two questions, answered without touching React:
 *
 *   planToday()   — "what does my day look like?" Buckets commitments into
 *                   today's timeline of timed blocks, untimed todos, things
 *                   carried over from earlier days, later days, and done.
 *   pickNowNext() — "what should I be doing right now?" The block in
 *                   progress (with time remaining), else the next block,
 *                   else the most recent one that slipped by.
 *
 * A timed block is a commitment with a start (`due_at`) and optionally a
 * length (`duration_minutes`) and a guard flag (`focus`) (ADR-0027). A
 * block with no length is a point in time: it has a start but no end, so
 * it can never be "in progress".
 *
 * Read-only Google Calendar events (ADR-0031) sit on the same timeline,
 * interleaved by start time, but stay separate from blocks: a timeline entry
 * carries either `commitment` (a block the user planned) or `event` (from
 * their calendar). Events never feed the Now/Next card — that card is about
 * what the user committed to. All-day events have no place on a clock, so
 * they're listed at the top of the timeline instead.
 *
 * A day task (`due_on`, e.g. a follow-up, ADR-0049) has a day but no time,
 * so it is listed under "Anytime today" on its day and is never a block.
 *
 * All day comparisons use the device's local clock, same as the rest of
 * the client.
 */
import { is24HourClock } from './phoneClock'

import { isAlarm } from './kinds'
import { dayStart, localDay, repeatLabel } from './dayTasks'

// How far ahead a block can start and still be "up next". Beyond this, the
// card would be nagging about tomorrow at 9pm tonight.
export const UP_NEXT_WINDOW_HOURS = 12

const MS_PER_MINUTE = 60000

/**
 * Whether two dates fall on the same local calendar day.
 *
 * @param {Date} a
 * @param {Date} b
 * @returns {boolean}
 */
export function isSameDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

/**
 * Start and end of a commitment's block.
 *
 * @param {{ due_at?: string | null, duration_minutes?: number | null }} commitment
 * @returns {{ start: Date, end: Date | null } | null} null when there's no start;
 *   `end` is null when no length is known
 */
export function blockSpan(commitment) {
  if (!commitment.due_at) return null
  const start = new Date(commitment.due_at)
  const minutes = commitment.duration_minutes
  const end = minutes > 0 ? new Date(start.getTime() + minutes * MS_PER_MINUTE) : null
  return { start, end }
}

/**
 * Where a block sits relative to now: 'past' (ended, or a point in time
 * already gone), 'now' (started and not yet ended), or 'later'.
 *
 * @param {{ start: Date, end: Date | null }} span
 * @param {Date} now
 * @returns {'past' | 'now' | 'later'}
 */
export function blockPhase(span, now) {
  if (span.start > now) return 'later'
  if (span.end && span.end > now) return 'now'
  return 'past'
}

function toBlock(commitment, now) {
  const span = blockSpan(commitment)
  return { commitment, ...span, phase: blockPhase(span, now) }
}

/**
 * Turn a calendar event into a timeline entry.
 *
 * @param {{ start_at: string, end_at: string }} event - from GET /calendar/today
 * @param {Date} now
 * @returns {{ event: object, start: Date, end: Date | null, phase: string }}
 */
export function toEventEntry(event, now) {
  const start = new Date(event.start_at)
  const endAt = new Date(event.end_at)
  const span = { start, end: endAt > start ? endAt : null }
  return { event, ...span, phase: blockPhase(span, now) }
}

const byStart = (a, b) => a.start - b.start

function isOnDay(span, now, midnight) {
  return isSameDay(span.start, now) || (span.start < midnight && span.end > midnight)
}

const utcDate = (iso) => new Date(iso).toISOString().slice(0, 10)

function isAllDayOn(event, now) {
  const day = localDay(now)
  return utcDate(event.start_at) <= day && day <= utcDate(event.end_at)
}

/**
 * Bucket commitments for the Today screen.
 *
 * - `timeline`: every commitment (open or done) starting today, or running
 *   past last midnight into today, as blocks sorted by start time. Each block carries its phase so the screen can
 *   mark what's in progress and what's slipped.
 * - `earlier`: open commitments from a previous day, oldest first —
 *   carried over, framed as "from earlier", never "overdue".
 * - `untimed`: open commitments with no time, in API order; a day task only
 *   on its day.
 * - `later`: open commitments on a future day, soonest first.
 * - `done`: done commitments not already shown on today's timeline.
 *
 * - `allDay`: all-day calendar events whose dates include today.
 *
 * Timed calendar `events` on today join `timeline` as `{ event, start, end,
 * phase }` entries. Events are re-checked against `now` because the list
 * may have been fetched on an earlier day.
 *
 * Commitments in any other status (e.g. abandoned) are left out.
 *
 * @param {Array} commitments
 * @param {Date} now
 * @param {Array} [events] - today's calendar events (GET /calendar/today)
 * @returns {{ timeline: Array, allDay: Array, earlier: Array, untimed: Array, later: Array, done: Array }}
 */
export function planToday(commitments, now = new Date(), events = []) {
  const plan = { timeline: [], allDay: [], earlier: [], untimed: [], later: [], done: [] }
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  for (const e of events) {
    if (e.all_day) {
      if (isAllDayOn(e, now)) plan.allDay.push(e)
      continue
    }
    const entry = toEventEntry(e, now)
    if (isOnDay(entry, now, midnight)) plan.timeline.push(entry)
  }
  for (const c of commitments) {
    if (c.status !== 'open' && c.status !== 'done') continue
    const span = blockSpan(c)
    if (span && isOnDay(span, now, midnight)) plan.timeline.push(toBlock(c, now))
    else if (c.status === 'done') plan.done.push(c)
    else if (!span && (!c.due_on || c.due_on === localDay(now))) plan.untimed.push(c)
    else if ((span?.start ?? dayStart(c.due_on)) < now) plan.earlier.push(c)
    else plan.later.push(c)
  }
  plan.timeline.sort(byStart)
  const dueTime = (c) => (c.due_at ? new Date(c.due_at) : dayStart(c.due_on))
  const byDue = (a, b) => dueTime(a) - dueTime(b)
  plan.earlier.sort(byDue)
  plan.later.sort(byDue)
  return plan
}

/**
 * What is still open tonight: carried-over items, today's, and ones with no
 * day. The evening's list shows these and its count is their number; the
 * server counts by the same rule (reflection_service.py, _is_still_open). A
 * routine with no time that was done today is left out: it stays on the list
 * for tomorrow, with no time that could move on (ADR-0052).
 *
 * @param {Array} commitments
 * @param {Date} now
 * @returns {Array} the open commitments, in the order to show them
 */
export function stillOpen(commitments, now = new Date()) {
  const plan = planToday(commitments, now)
  const today = plan.timeline.filter((b) => b.commitment.status === 'open').map((b) => b.commitment)
  const doneToday = (c) => !c.due_on && repeatLabel(c) !== null && c.last_done_on === localDay(now)
  return [...plan.earlier, ...today, ...plan.untimed.filter((c) => !doneToday(c))]
}

/**
 * Where the "now" line goes on today's timeline: before the first block
 * that hasn't started yet (or at the end when everything has). Returns -1
 * while an open block or a calendar event is in progress, since that entry
 * already marks now.
 *
 * @param {Array<{ phase: string }>} timeline - planToday().timeline
 * @returns {number} insertion index, or -1 for no line
 */
export function nowMarkerIndex(timeline) {
  const marksNow = (b) => b.phase === 'now' && (b.event || b.commitment.status === 'open')
  if (timeline.some(marksNow)) return -1
  const next = timeline.findIndex((b) => b.phase === 'later')
  return next === -1 ? timeline.length : next
}

// Section titles on the Today screen, in display order. Carried-over items
// are "From earlier", never "Overdue" (PRD §5 principle 3).
export const TODAY_SECTION_TITLES = {
  timeline: "Today's plan",
  untimed: 'Anytime today',
  earlier: 'From earlier',
  later: 'Coming up',
  done: 'Done',
}

/**
 * Turn a planToday() result into SectionList sections, omitting empty ones.
 *
 * Every row carries a stable `key` and a `kind`: 'block' (a planned block,
 * under `block`), 'event' (a timed calendar event, under `entry`),
 * 'all-day' (an all-day calendar event, under `event`, listed first),
 * 'now-line' (where now falls on the timeline), or 'todo' (a plain
 * commitment, under `commitment`). `count` is the number of entries in the
 * section, not counting the now line.
 *
 * @param {ReturnType<typeof planToday>} plan
 * @returns {Array<{ key: string, title: string, count: number, data: Array }>}
 */
export function todaySections(plan) {
  const sections = []
  const allDay = plan.allDay ?? []
  if (plan.timeline.length > 0 || allDay.length > 0) {
    const rows = plan.timeline.map(timelineRow)
    const marker = plan.timeline.length > 0 ? nowMarkerIndex(plan.timeline) : -1
    if (marker !== -1) rows.splice(marker, 0, { key: 'now-line', kind: 'now-line' })
    const allDayRows = allDay.map((event) => ({ key: `event:${event.id}`, kind: 'all-day', event }))
    const count = plan.timeline.length + allDay.length
    sections.push({ key: 'timeline', title: TODAY_SECTION_TITLES.timeline, count, data: [...allDayRows, ...rows] })
  }
  for (const key of ['untimed', 'earlier', 'later', 'done']) {
    const list = plan[key]
    if (list.length === 0) continue
    const data = list.map((commitment) => ({ key: commitment.id, kind: 'todo', commitment }))
    sections.push({ key, title: TODAY_SECTION_TITLES[key], count: list.length, data })
  }
  return sections
}

function timelineRow(entry) {
  if (entry.event) return { key: `event:${entry.event.id}`, kind: 'event', entry }
  return { key: entry.commitment.id, kind: 'block', block: entry }
}

/**
 * The one-line summary over today's timeline: how many of today's blocks
 * are done, and the planned length of the guarded (focus) blocks among
 * them, which the Today screen shows as "focused" (ADR-0033). There is no
 * record of time actually spent, so a done guarded block counts its full
 * planned length. Calendar events on the timeline are not the user's own
 * blocks, so they don't count (ADR-0031).
 *
 * @param {ReturnType<typeof planToday>} plan
 * @returns {{ done: number, total: number, focusedMinutes: number } | null}
 *   null when no block of the user's own is on today's timeline
 */
export function daySummary(plan) {
  const blocks = plan.timeline.filter((entry) => entry.commitment)
  const total = blocks.length
  if (total === 0) return null
  const doneBlocks = blocks.filter((b) => b.commitment.status === 'done')
  const focusedMinutes = doneBlocks
    .filter((b) => b.commitment.focus && b.commitment.duration_minutes > 0)
    .reduce((sum, b) => sum + b.commitment.duration_minutes, 0)
  return { done: doneBlocks.length, total, focusedMinutes }
}

/**
 * Minutes left until `end`, rounded up so a block never reads "0 min left"
 * while it is still running.
 *
 * @param {Date} end
 * @param {Date} now
 * @returns {number}
 */
export function minutesLeft(end, now) {
  return Math.max(0, Math.ceil((end.getTime() - now.getTime()) / MS_PER_MINUTE))
}

/**
 * Pick what the Now/Next card should show.
 *
 * Preference order:
 *   1. 'now'     — a block in progress (the one that started most recently,
 *                  if several overlap), with minutes remaining.
 *   2. 'next'    — the soonest block starting within UP_NEXT_WINDOW_HOURS.
 *   3. 'earlier' — the most recent one that slipped by, framed "still on?".
 *
 * `then` is the next block after the chosen 'now' one, so the card can say
 * what follows; it is null otherwise.
 *
 * @param {Array} commitments - any commitments; only open + timed ones count
 * @param {Date} now
 * @returns {{ kind: 'now' | 'next' | 'earlier', commitment: object, start: Date,
 *   end: Date | null, minutesLeft: number | null, then: object | null } | null}
 */
export function pickNowNext(commitments, now = new Date()) {
  const blocks = commitments.filter((c) => c.status === 'open' && c.due_at).map((c) => toBlock(c, now))
  const windowEnd = now.getTime() + UP_NEXT_WINDOW_HOURS * 3600 * 1000
  const upcoming = blocks.filter((b) => b.phase === 'later' && b.start.getTime() <= windowEnd).sort(byStart)

  const running = blocks.filter((b) => b.phase === 'now').sort((a, b) => b.start - a.start)
  if (running.length > 0) {
    const b = running[0]
    return { kind: 'now', ...pick(b), minutesLeft: minutesLeft(b.end, now), then: upcoming[0]?.commitment ?? null }
  }
  if (upcoming.length > 0) return { kind: 'next', ...pick(upcoming[0]), minutesLeft: null, then: null }

  // An alarm that has rung is over: nothing to ask about (ADR-0050).
  const slipped = blocks.filter((b) => b.phase === 'past' && !isAlarm(b.commitment)).sort((a, b) => b.start - a.start)
  if (slipped.length > 0) return { kind: 'earlier', ...pick(slipped[0]), minutesLeft: null, then: null }
  return null
}

function pick(block) {
  return { commitment: block.commitment, start: block.start, end: block.end }
}

/**
 * Short clock label on the phone's own clock: "2:30 PM", or "14:30" when it
 * is set to 24 hours.
 *
 * @param {Date} date
 * @returns {string}
 */
export function clockTime(date) {
  const is24Hour = is24HourClock()
  if (is24Hour) return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')
  return date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    ...(is24Hour === false && { hour12: true }),
  })
}
