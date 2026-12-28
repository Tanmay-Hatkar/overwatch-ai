/**
 * dayTasks.js — tasks that belong to a day and have no time (ADR-0047):
 * follow-ups, and anything repeating every N days. The server keeps the day
 * in `due_on` ("2027-01-02", the user's local date) and leaves `due_at` null,
 * so nothing that schedules by time ever buzzes for one.
 *
 *   dayStart()       a due_on as local midnight
 *   localDay()       a Date as a due_on
 *   repeatLabel()    "every 4 days", "daily", or null
 *   movesOnWhenDone()  whether finishing one can move it, so an undo restores it
 *   reopenChanges()  the PATCH body that undoes finishing or dropping one
 */

/**
 * Local midnight of a due_on day. (new Date('2027-01-02') would read it as
 * UTC, which is the day before in the Americas.)
 *
 * Args:
 *   dueOn: 'YYYY-MM-DD', or null.
 *
 * Returns:
 *   A Date, or null when there is no day.
 */
export function dayStart(dueOn) {
  if (!dueOn) return null
  const [year, month, day] = dueOn.split('-').map(Number)
  return new Date(year, month - 1, day)
}

/** A Date's local calendar day as 'YYYY-MM-DD'. */
export function localDay(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * How a commitment repeats, in words.
 *
 * Returns:
 *   'every 4 days', 'daily', 'weekly', or null for a one-off.
 */
export function repeatLabel(commitment) {
  if (commitment.repeat_every_days) return `every ${commitment.repeat_every_days} days`
  const { recurrence } = commitment
  return recurrence && recurrence !== 'none' ? recurrence : null
}

/**
 * Whether undoing a finish must put back more than the status: true for a
 * day task and for anything that repeats, timed or not, since finishing a
 * repeating one moved it on and counted it.
 */
export function movesOnWhenDone(commitment) {
  return !!commitment.due_on || repeatLabel(commitment) !== null
}

/**
 * What to send to put a finished or dropped commitment back exactly as it
 * was. Finishing a repeating one moved it on, so its old time or day goes
 * back too, and its count of times done and the day it was last done.
 *
 * Args:
 *   before: the commitment before the change.
 *
 * Returns:
 *   A PATCH /commitments/{id} body. Only a time or day it had is included:
 *   an explicit null would clear its block length. A null last_done_on is
 *   sent, to clear the day of a first finish.
 */
export function reopenChanges(before) {
  const changes = { status: 'open' }
  if (before.due_at) changes.due_at = before.due_at
  if (before.due_on) changes.due_on = before.due_on
  if (before.times_done !== undefined) changes.times_done = before.times_done
  if (before.last_done_on !== undefined) changes.last_done_on = before.last_done_on
  return changes
}
