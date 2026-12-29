/**
 * phoneClock.js — the phone's 12/24-hour clock setting.
 *
 * Android's setting is separate from its language, and JavaScript only sees
 * the language, so the native TaskNudges module reads it. That module also
 * writes the reminders, so both say the same time.
 */
import { requireOptionalNativeModule } from 'expo'

/**
 * @returns {boolean|null} true for a 24-hour clock, false for 12-hour, null
 *   where the setting can't be read (iOS, web): the language then decides
 */
export function is24HourClock() {
  try {
    return requireOptionalNativeModule('TaskNudges')?.is24HourClock?.() ?? null
  } catch {
    return null
  }
}
