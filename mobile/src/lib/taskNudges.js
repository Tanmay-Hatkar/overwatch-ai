/**
 * taskNudges.js — the JS side of task nudges and the task timer (ADR-0044).
 *
 * The nudges run natively (modules/task-nudges): alarms, the Start / Done /
 * Later buttons, the live timer and an hourly background refresh, so they
 * arrive and can be answered without the app open. This file only hands the
 * native side what changes:
 *
 *   - the session token (sign-in / sign-out), for the background refresh
 *     (taskNudgesConfig.js, re-exported here);
 *   - the latest commitments, whenever they load or change (Today load, app
 *     start and foreground, after chat changes the plan);
 *   - tasks done, dropped or deleted in the app, so a running timer stops
 *     (a routine stays open when done, so a re-plan alone can't tell);
 *   - tasks reopened in the app, so a Done given on a notification no longer
 *     keeps them quiet;
 *   - the must-do ladder's intensity setting;
 *   - usage-log events recorded natively (reminder_scheduled,
 *     reminder_delivered, reminder_response, timer_started, timer_stopped),
 *     drained into the private usage log (ADR-0036).
 *
 * Android only. Everywhere else every call is a no-op.
 */
import { AppState } from 'react-native'
import TaskNudges from '../../modules/task-nudges'
import { listCommitments } from '../api'
import { clearTaskNudges, configureTaskNudges, isTaskNudgesSupported, startNudgeFetch } from './taskNudgesConfig'
import { track, trackNativeError } from './usageLog'

/** The must-do ladder's intensities, mildest first. */
export const INTENSITIES = [
  { value: 'chill', label: 'Chill', description: 'A few gentle nudges, no full-screen alert.' },
  { value: 'normal', label: 'Normal', description: 'Louder through the day, one full-screen last call.' },
  { value: 'unhinged', label: 'Unhinged', description: 'Duolingo-owl energy. You asked for it.' },
]

export const DEFAULT_INTENSITY = 'normal'

export { clearTaskNudges, configureTaskNudges, isTaskNudgesSupported }

/**
 * Re-plan every task nudge from these commitments. Best-effort: never
 * throws, so a scheduling problem can't break the screen that called it.
 *
 * Args:
 *   commitments: the user's commitments, as GET /commitments returns them.
 *   order: startNudgeFetch() from just before they were fetched; the list is
 *     dropped if a newer one was already used or the user has signed out.
 *
 * Returns:
 *   The nudges now scheduled ([] when unsupported or on failure).
 */
export async function syncTaskNudges(commitments, order) {
  if (!isTaskNudgesSupported()) return []
  try {
    const planned = await TaskNudges.sync(JSON.stringify(commitments ?? []), order)
    await drainNativeUsageEvents()
    return planned ?? []
  } catch (err) {
    trackNativeError('task_nudges', 'sync', err)
    return []
  }
}

/**
 * Fetch the commitments and re-plan: for app start, coming back to the
 * foreground, and after chat changed the plan.
 *
 * Returns:
 *   The nudges now scheduled ([] when unsupported or on failure).
 */
export async function refreshTaskNudges() {
  if (!isTaskNudgesSupported()) return []
  const order = startNudgeFetch()
  try {
    return await syncTaskNudges(await listCommitments(), order)
  } catch {
    // Offline or signed out: the native side keeps the last plan and its
    // background refresh tries again.
    return []
  }
}

/**
 * Tell the native side a task was done, dropped or deleted in the app: its
 * nudge is taken down, its timer stops (if it has one running) and its Later
 * and must-do Keep are forgotten.
 * Best-effort: never throws.
 *
 * Args:
 *   commitmentId: the task's id.
 *   outcome: 'done' | 'dropped' | 'deleted', recorded on timer_stopped.
 */
export async function stopTaskTimer(commitmentId, outcome) {
  if (!isTaskNudgesSupported() || !commitmentId) return
  try {
    await TaskNudges.stopTimer(commitmentId, outcome)
    await drainNativeUsageEvents()
  } catch (err) {
    trackNativeError('task_nudges', 'stopTimer', err)
  }
}

/**
 * Tell the native side a task was reopened in the app, once the server has
 * accepted it: a Done or Drop still queued from a notification is withdrawn,
 * and its nudges and distraction popup may come back. Call before re-planning
 * either. Best-effort: never throws.
 *
 * Args:
 *   commitmentId: the task's id.
 */
export async function reopenTask(commitmentId) {
  if (!isTaskNudgesSupported() || !commitmentId) return
  try {
    await TaskNudges.reopenTask(commitmentId)
  } catch (err) {
    trackNativeError('task_nudges', 'reopenTask', err)
  }
}

/**
 * Move usage-log events recorded natively into the JS usage log, which
 * uploads them (ADR-0036). Ids and numbers only; never task text.
 */
export async function drainNativeUsageEvents() {
  if (!isTaskNudgesSupported()) return
  try {
    const events = (await TaskNudges.drainEvents()) ?? []
    for (const e of events) track(e.type, e.properties ?? {}, e.at)
  } catch (err) {
    trackNativeError('task_nudges', 'drainEvents', err)
  }
}

/**
 * Listen for changes made natively (a notification answer, a background
 * refresh), e.g. so an open Today screen reloads.
 *
 * Args:
 *   listener: called with no arguments on each change.
 *
 * Returns:
 *   An unsubscribe function.
 */
export function onTaskNudgesChanged(listener) {
  if (!isTaskNudgesSupported()) return () => {}
  try {
    const subscription = TaskNudges.addListener('changed', () => {
      drainNativeUsageEvents()
      listener()
    })
    return () => subscription.remove()
  } catch (err) {
    trackNativeError('task_nudges', 'addListener', err)
    return () => {}
  }
}

/**
 * Keep the native side current while signed in: hand it the stored token
 * (so users signed in before this existed get background refresh too),
 * re-plan now, and again each time the app comes back to the foreground.
 * Call once after sign-in.
 *
 * Args:
 *   getToken: async () => the stored session token, or null.
 *
 * Returns:
 *   A function that stops the foreground listener.
 */
export function startTaskNudges(getToken) {
  if (!isTaskNudgesSupported()) return () => {}
  Promise.resolve()
    .then(getToken)
    .then(configureTaskNudges)
    .catch(() => {})
    .then(refreshTaskNudges)
  let last = AppState.currentState
  const subscription = AppState.addEventListener('change', (next) => {
    if (next === 'active' && last !== 'active') refreshTaskNudges()
    last = next
  })
  return () => subscription.remove()
}

/**
 * The must-do ladder's intensity ('chill' | 'normal' | 'unhinged').
 *
 * Returns:
 *   The stored intensity, or the default when unsupported or unreadable.
 */
export async function getNudgeIntensity() {
  if (!isTaskNudgesSupported()) return DEFAULT_INTENSITY
  try {
    return (await TaskNudges.getSettings())?.intensity ?? DEFAULT_INTENSITY
  } catch {
    return DEFAULT_INTENSITY
  }
}

/**
 * Set the must-do ladder's intensity; today's remaining nudges re-plan at once.
 *
 * Args:
 *   intensity: 'chill' | 'normal' | 'unhinged'.
 */
export async function setNudgeIntensity(intensity) {
  if (!isTaskNudgesSupported()) return
  try {
    await TaskNudges.setIntensity(intensity)
    await drainNativeUsageEvents()
  } catch (err) {
    trackNativeError('task_nudges', 'setIntensity', err)
  }
}

/**
 * Whether the must-do's last call can take over the screen. Android 14+ has
 * a per-app switch for this, off by default for apps that aren't alarm
 * clocks; when off, the last call is a loud heads-up notification instead.
 *
 * Returns:
 *   true when allowed (or nothing to ask), false when the switch is off.
 */
export async function canUseFullScreenAlerts() {
  if (!isTaskNudgesSupported()) return true
  try {
    return await TaskNudges.canUseFullScreen()
  } catch (err) {
    trackNativeError('task_nudges', 'canUseFullScreen', err)
    return true
  }
}

/** Open the system switch for full-screen alerts. Best-effort. */
export async function openFullScreenAlertSettings() {
  if (!isTaskNudgesSupported()) return
  try {
    await TaskNudges.openFullScreenSettings()
  } catch (err) {
    trackNativeError('task_nudges', 'openFullScreenSettings', err)
  }
}
