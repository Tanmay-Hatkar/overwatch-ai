/**
 * usageEvents.js — pure helpers that turn app state into usage-log events
 * (ADR-0036). No React, no I/O: the screens call these, then hand the
 * results to usageLog.js.
 *
 *   blockPhaseEvents()  timed blocks that started or ended recently
 *   changedFields()     which fields an edit changed (names only)
 *   planProps()         the shape of a commitment, without its text
 *   isTimedBlock()      has a start and a length
 */
import { blockSpan } from './today'

/** Only look this far back for block starts/ends, so old history isn't replayed. */
export const BLOCK_PHASE_LOOKBACK_MS = 24 * 60 * 60_000

/** Fields an edit sheet can change that are worth naming. */
const EDITABLE_FIELDS = ['text', 'due_at', 'due_on', 'duration_minutes', 'focus', 'status', 'reminder_lead_minutes']

/** A timed block: a start and a length (ADR-0027). */
export function isTimedBlock(commitment) {
  return !!commitment?.due_at && Number(commitment?.duration_minutes) > 0
}

/**
 * The shape of a commitment for the log: its id and timing, never its text.
 *
 * @returns {{commitment_id: string, timed: boolean, focus: boolean, duration_minutes: number|null}}
 */
export function planProps(commitment) {
  return {
    commitment_id: commitment?.id,
    timed: isTimedBlock(commitment),
    focus: !!commitment?.focus,
    duration_minutes: commitment?.duration_minutes ?? null,
  }
}

/**
 * Block starts and ends that happened in the lookback window before `now`.
 * Each comes with a stable key so it is logged once however often this
 * runs, and with the block's own start/end time as when it happened.
 *
 * @param {Array<object>} commitments
 * @param {Date} now
 * @returns {Array<{key: string, type: string, properties: object, at: Date}>}
 */
export function blockPhaseEvents(commitments, now) {
  const out = []
  const since = now.getTime() - BLOCK_PHASE_LOOKBACK_MS
  for (const c of commitments || []) {
    if (!isTimedBlock(c)) continue
    const span = blockSpan(c)
    if (!span?.end) continue
    const occurrence = `${c.id}@${span.start.toISOString()}`
    const inWindow = (t) => t.getTime() <= now.getTime() && t.getTime() > since
    if (inWindow(span.start)) {
      out.push({
        key: `block_started:${occurrence}`,
        type: 'block_started',
        properties: { block_id: c.id, duration_minutes: c.duration_minutes, focus: !!c.focus },
        at: span.start,
      })
    }
    if (inWindow(span.end)) {
      const done = c.status === 'done'
      out.push({
        key: `block_ended:${occurrence}`,
        type: 'block_ended',
        properties: { block_id: c.id, done },
        at: span.end,
      })
      if (!done) {
        out.push({
          key: `block_skipped:${occurrence}`,
          type: 'block_skipped',
          properties: { block_id: c.id, reason: 'ended_open' },
          at: span.end,
        })
      }
    }
  }
  return out
}

/**
 * The names of the fields an edit changed, sorted (no values: those could
 * be the plan's text).
 *
 * @param {object} before the commitment as it was
 * @param {object} changes the fields sent to the server
 * @returns {string[]}
 */
export function changedFields(before, changes) {
  return EDITABLE_FIELDS.filter((field) => {
    if (!(field in (changes || {}))) return false
    const a = before?.[field] ?? null
    const b = changes[field] ?? null
    if (field === 'due_at' && a && b) return Date.parse(a) !== Date.parse(b)
    return a !== b
  }).sort()
}

/** Minutes a block's start moved by (+ later, - earlier), or null. */
export function minutesMoved(before, changes) {
  const a = Date.parse(before?.due_at)
  const b = Date.parse(changes?.due_at)
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 60_000) : null
}
