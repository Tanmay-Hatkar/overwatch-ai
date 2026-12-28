/**
 * guardDays.js — the guarded blocks of the days after today (ADR-0046).
 *
 * GET /focus/today only covers today, so the coming days are worked out here
 * from the commitments themselves. This mirrors `_is_guardable`,
 * `_occurrence_days` and `_occurrence` in the backend's focus_rules.py: keep
 * the two in step. Pure; days and times are the phone's local ones, the zone
 * the app also sends to GET /focus/today.
 */

/** How many days after today are handed to the guard. Seven always includes the next weekly repeat. */
export const DAYS_AHEAD = 7

const MS_PER_MINUTE = 60_000

/**
 * Guarded block occurrences that start on one of the `daysAhead` days after
 * `today`. Blocks starting today are left to GET /focus/today.
 *
 * @param {Array<object>} commitments from GET /commitments (any status)
 * @param {string} today the user's local date, YYYY-MM-DD
 * @param {number} [daysAhead]
 * @returns {Array<{id: string, text: string, reminder_phrase: string|null, start: string, end: string}>}
 *   the same shape as GET /focus/today's blocks, by start
 */
export function guardedBlocksAfter(commitments, today, daysAhead = DAYS_AHEAD) {
  const [year, month, date] = today.split('-').map(Number)
  const days = Array.from({ length: daysAhead }, (_, i) => new Date(year, month - 1, date + i + 1))
  return (commitments || [])
    .filter(isGuardable)
    .flatMap((c) => days.map((day) => startOn(c, day)).filter(Boolean).map((start) => toBlock(c, start)))
    .sort((a, b) => a.start.localeCompare(b.start))
}

/** An open block with a start, a length, and the guard switched on. */
function isGuardable(c) {
  return c.status === 'open' && !!c.focus && c.duration_minutes > 0 && Number.isFinite(Date.parse(c.due_at))
}

/** When the commitment starts on local `day`, or null if it doesn't occur then. */
function startOn(commitment, day) {
  const first = new Date(commitment.due_at)
  const firstDay = new Date(first.getFullYear(), first.getMonth(), first.getDate())
  if (day.getTime() === firstDay.getTime()) return first
  if (day < firstDay || !repeatsOn(commitment.recurrence, firstDay, day)) return null
  // The usual wall-clock time, so a repeat stays at 9:00 across a clock change.
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), first.getHours(), first.getMinutes(), first.getSeconds())
}

function repeatsOn(recurrence, firstDay, day) {
  if (recurrence === 'daily') return true
  return recurrence === 'weekly' && firstDay.getDay() === day.getDay()
}

function toBlock(commitment, start) {
  return {
    id: commitment.id,
    text: commitment.text,
    reminder_phrase: commitment.reminder_phrase ?? null,
    start: start.toISOString(),
    end: new Date(start.getTime() + commitment.duration_minutes * MS_PER_MINUTE).toISOString(),
  }
}
