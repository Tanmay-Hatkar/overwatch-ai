/**
 * when.js — the quick "When?" picks in the todo sheet (ADR-0033): one tap
 * for the common start times instead of opening a date and a time picker.
 * Pure, so the rules are tested without rendering the sheet.
 */

/** The quick picks, in display order. 'anytime' means no due time. */
export const WHEN_PRESETS = [
  { key: 'anytime', label: 'Anytime' },
  { key: 'now', label: 'Now' },
  { key: 'in1h', label: 'In 1 hr' },
  { key: 'tonight', label: 'Tonight' },
  { key: 'tomorrow', label: 'Tomorrow' },
]

// "Tonight" and "Tomorrow" start at these local hours.
export const TONIGHT_HOUR = 20
export const TOMORROW_HOUR = 9
// Picked times round up to the next 5 minutes, like a person would say them.
const ROUND_MINUTES = 5

function roundUp(date) {
  const d = new Date(date)
  d.setSeconds(0, 0)
  const extra = (ROUND_MINUTES - (d.getMinutes() % ROUND_MINUTES)) % ROUND_MINUTES
  d.setMinutes(d.getMinutes() + extra)
  return d
}

/**
 * The start time a quick pick stands for.
 *
 * Args:
 *   key: a WHEN_PRESETS key other than 'anytime'.
 *   now: the current time.
 *
 * Returns:
 *   A Date: 'now' and 'in1h' round up to the next 5 minutes; 'tonight' is
 *   8 PM today, or now (rounded) once it's already past 8 PM; 'tomorrow'
 *   is 9 AM tomorrow. null for 'anytime' or an unknown key.
 */
export function presetTime(key, now = new Date()) {
  switch (key) {
    case 'now':
      return roundUp(now)
    case 'in1h':
      return roundUp(new Date(now.getTime() + 60 * 60000))
    case 'tonight': {
      const eight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), TONIGHT_HOUR, 0)
      return eight > now ? eight : roundUp(now)
    }
    case 'tomorrow':
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, TOMORROW_HOUR, 0)
    default:
      return null
  }
}

/**
 * When "Move to tomorrow" puts a commitment: tomorrow at the same clock
 * time it had, or at 9 AM tomorrow if it had no time.
 *
 * Args:
 *   commitment: { due_at?: string | null }
 *   now: the current time; "tomorrow" is the day after this.
 *
 * Returns:
 *   A Date.
 */
export function tomorrowFor(commitment, now = new Date()) {
  const tomorrow = presetTime('tomorrow', now)
  if (!commitment.due_at) return tomorrow
  const due = new Date(commitment.due_at)
  tomorrow.setHours(due.getHours(), due.getMinutes(), 0, 0)
  return tomorrow
}
