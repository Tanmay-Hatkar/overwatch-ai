/**
 * taskNudgesConfig.js — hand the task nudges' native side the session token
 * on sign-in and clear it on sign-out (ADR-0044), as lib/widget.js does for
 * the widget. Kept apart from taskNudges.js, and free of the usage log, so
 * lib/auth.js can call it without an import cycle (auth -> usageLog -> auth).
 *
 * Android only; best-effort everywhere: a native failure never blocks
 * sign-in or sign-out.
 */
import { Platform } from 'react-native'
import TaskNudges from '../../modules/task-nudges'
import { apiBase } from './apiBase'

/** Whether task nudges run on this device. */
export function isTaskNudgesSupported() {
  return Platform.OS === 'android'
}

/**
 * Number a commitments fetch as it starts, and pass the number to
 * syncTaskNudges with the list. The native side drops a list when one whose
 * fetch started later was already used (its own background refresh counts
 * too), or when the user signed out in between.
 *
 * Returns:
 *   The fetch's number; 0, which is never used, when unsupported or on failure.
 */
export function startNudgeFetch() {
  if (!isTaskNudgesSupported()) return 0
  try {
    return TaskNudges.startFetch()
  } catch {
    return 0
  }
}

/**
 * Give the native side the session token so its background refresh and
 * notification buttons can reach the backend.
 *
 * Args:
 *   token: the signed-in session token.
 *
 * Returns:
 *   true when the native side took it.
 */
export async function configureTaskNudges(token) {
  if (!isTaskNudgesSupported() || !token) return false
  try {
    return await TaskNudges.configure(apiBase(), token)
  } catch {
    return false
  }
}

/**
 * Forget the token and every scheduled nudge (sign-out).
 *
 * Returns:
 *   true when the native side cleared it.
 */
export async function clearTaskNudges() {
  if (!isTaskNudgesSupported()) return false
  try {
    return await TaskNudges.clear()
  } catch {
    return false
  }
}
