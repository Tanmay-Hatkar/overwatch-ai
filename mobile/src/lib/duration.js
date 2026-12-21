/**
 * duration.js — pure helpers for a timed block's length (ADR-0027).
 *
 * The backend stores `duration_minutes` as whole minutes in 1..1440, or
 * null for "no length". These helpers keep the edit form's free-text
 * minutes field and its quick-pick chips on the same rules.
 */

// Same bound as the backend's MAX_DURATION_MINUTES: one day.
export const MAX_DURATION_MINUTES = 1440

// Quick-pick lengths offered as chips in the edit form, in minutes. The
// task timer counts down from the length (ADR-0044).
export const DURATION_PRESETS = [30, 60, 90, 120, 180]

/**
 * Parse the minutes field into a valid duration, or null.
 *
 * @param {string} text - what the user typed (e.g. "90")
 * @returns {number | null} whole minutes in 1..MAX_DURATION_MINUTES, else null
 */
export function parseDurationInput(text) {
  const trimmed = String(text ?? '').trim()
  if (!/^\d+$/.test(trimmed)) return null
  const minutes = Number(trimmed)
  return minutes >= 1 && minutes <= MAX_DURATION_MINUTES ? minutes : null
}

/**
 * A short human label for a length: 30 -> "30 min", 60 -> "1 hr", 90 -> "1.5 hr".
 *
 * @param {number} minutes
 * @returns {string}
 */
export function formatDuration(minutes) {
  if (minutes < 60) return `${minutes} min`
  const hours = minutes / 60
  return Number.isInteger(hours) || Number.isInteger(hours * 2)
    ? `${hours} hr`
    : `${Math.floor(hours)} hr ${minutes % 60} min`
}
