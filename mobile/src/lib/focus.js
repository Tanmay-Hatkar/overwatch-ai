/**
 * focus.js — small pure text helpers for the Today screen's header and
 * Now/Next card: relative times, the greeting, and the user's first name.
 * Choosing *which* block to show lives in today.js (pickNowNext).
 */

/**
 * Human relative time: "in 48 min", "in 2 hr", "in 1 hr 30 min",
 * "20 min ago", "3 hr ago", "now".
 *
 * @param {Date} due
 * @param {Date} now
 * @returns {string}
 */
export function relativeTime(due, now = new Date()) {
  const diffMin = Math.round((due.getTime() - now.getTime()) / 60000)
  const abs = Math.abs(diffMin)
  if (abs < 1) return 'now'
  const hours = Math.floor(abs / 60)
  const mins = abs % 60
  let span
  if (hours === 0) span = `${mins} min`
  else if (mins === 0 || hours >= 3) span = `${hours} hr`
  else span = `${hours} hr ${mins} min`
  return diffMin > 0 ? `in ${span}` : `${span} ago`
}

/**
 * Time-of-day greeting for the header.
 *
 * @param {Date} now
 * @returns {string}
 */
export function greetingFor(now = new Date()) {
  const h = now.getHours()
  if (h < 5) return 'Still up'
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

// From this hour on, the day's note is the evening reflection rather than
// the morning brief (ADR-0033).
export const EVENING_NOTE_HOUR = 15

/**
 * Which daily note fits the time of day: the morning brief until mid
 * afternoon, the evening reflection after. Picks the Reflect tab's
 * default and the shortcut on Today.
 *
 * @param {Date} now
 * @returns {'morning' | 'evening'}
 */
export function dailyNoteFor(now = new Date()) {
  const h = now.getHours()
  return h >= 5 && h < EVENING_NOTE_HOUR ? 'morning' : 'evening'
}

/**
 * First name for the greeting, from the user's display name (falling back
 * to the email's local part). Returns '' when there's nothing usable.
 *
 * @param {{ name?: string, email?: string } | null} user
 * @returns {string}
 */
export function firstNameOf(user) {
  const source = (user?.name || user?.email?.split('@')[0] || '').trim()
  return source.split(/\s+/)[0] || ''
}
