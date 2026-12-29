/**
 * ringAlarm.js — Tier 2 "ring" escalation (ADR-0019).
 *
 * notifications.js's Tier-1 reminder is a normal, dismissible heads-up
 * notification -- easy to swipe away without acting on it. This module adds
 * a Tier-2 fallback: if a commitment is still open ESCALATE_AFTER_MINUTES
 * after its due time, the native RingAlarm module (Android only, at
 * modules/ring-alarm) shows a full-screen, ringtone-looping alarm -- the
 * "the phone actually rings" experience. Direct port of
 * frontend/src/lib/ringAlarm.js's reconcile algorithm onto that module.
 *
 * Android-only. No-op everywhere else -- iOS has no equivalent full-screen-
 * intent API, and the module's web stub also just no-ops.
 */
import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import RingAlarm from '../../modules/ring-alarm'
import { notifId, applyReminderAction } from './notifications'
import { clockTime } from './today'
import { track } from './usageLog'

/** Minutes after due_at that Tier 2 rings, if the commitment is still open. */
export const ESCALATE_AFTER_MINUTES = 10

/**
 * Kinds that still ring (ADR-0044): fixed-time things with other people,
 * where missing it costs most. Every other task gets one quiet task nudge,
 * and only the starred must-do escalates (its own ladder), so a todo never
 * turns into an alarm.
 */
export const RING_KINDS = new Set(['meeting', 'event'])

const SCHEDULED_IDS_KEY = 'ow.ring.scheduledIds'
const ENABLED_KEY = 'ow.ring.enabled'

function isSupported() {
  return Platform.OS === 'android'
}

/** True if the user has opted into Tier-2 ring escalation. Android-only, default on. */
export async function isRingEscalationEnabled() {
  if (!isSupported()) return false
  try {
    const stored = await SecureStore.getItemAsync(ENABLED_KEY)
    return stored === null ? true : stored === 'true'
  } catch {
    return true
  }
}

/** Persist the ring-escalation toggle. Takes effect on the next reminder sync. */
export async function setRingEscalationEnabled(enabled) {
  if (!isSupported()) return
  try {
    await SecureStore.setItemAsync(ENABLED_KEY, String(enabled))
  } catch {
    // ignore
  }
}

/** Rings set so far: {ring id: epoch ms}, or null for the time when an older version only kept ids. */
async function getScheduled() {
  try {
    const raw = await SecureStore.getItemAsync(SCHEDULED_IDS_KEY)
    const saved = raw ? JSON.parse(raw) : {}
    return Array.isArray(saved) ? Object.fromEntries(saved.map((id) => [id, null])) : saved
  } catch {
    return {}
  }
}

async function setScheduled(scheduled) {
  try {
    await SecureStore.setItemAsync(SCHEDULED_IDS_KEY, JSON.stringify(scheduled))
  } catch {
    // ignore -- worst case we re-cancel a stale id next sync, which is harmless
  }
}

/**
 * AlarmManager needs a 32-bit int id; commitment ids are UUID strings. This
 * is a stable, deterministic string hash (not cryptographic) -- collisions
 * are theoretically possible but vanishingly unlikely at the scale of one
 * user's open commitments.
 */
function numericRingId(commitmentId) {
  let hash = 0
  for (let i = 0; i < commitmentId.length; i++) {
    hash = (hash * 31 + commitmentId.charCodeAt(i)) | 0
  }
  return hash & 0x7fffffff
}

/** Schedule (or replace) the Tier-2 ring alarm for a commitment. Best-effort. */
async function scheduleRing(id, commitmentId, title, body, atMillis) {
  if (!isSupported()) return
  try {
    await RingAlarm.ring(id, commitmentId, title, body, atMillis)
  } catch {
    // best-effort -- a missed Tier-2 schedule shouldn't break Tier-1
  }
}

/** Cancel a pending (or already-firing) Tier-2 ring for a numeric ring id. Best-effort. */
export async function cancelRing(id) {
  if (!isSupported()) return
  try {
    await RingAlarm.cancelRing(id)
  } catch {
    // best-effort
  }
}

/** Android 14+ full-screen-intent permission state. True (n/a) on older APIs / non-Android. */
export async function checkFullScreenIntentPermission() {
  if (!isSupported()) return true
  try {
    return await RingAlarm.checkFullScreenIntentPermission()
  } catch {
    return true
  }
}

/** Deep-link to the OS settings screen to grant USE_FULL_SCREEN_INTENT (Android 14+). */
export async function openFullScreenIntentSettings() {
  if (!isSupported()) return
  try {
    await RingAlarm.openFullScreenIntentSettings()
  } catch {
    // ignore
  }
}

/**
 * What the ring says: the task and its current time ("Still pending: Study
 * (9:05 PM – 9:20 PM)"). Never the stored reminder_phrase, which was written
 * for the time the task had then and may name another one (ADR-0045).
 */
function ringBody({ text, due_at: dueAt, duration_minutes: minutes }) {
  const start = new Date(dueAt)
  const range = [start, ...(minutes > 0 ? [new Date(start.getTime() + minutes * 60_000)] : [])]
  return `Still pending: ${text} (${range.map(clockTime).join(' – ')})`
}

/**
 * Reconcile Tier-2 ring alarms with the current open commitments -- the
 * Tier-2 counterpart of syncCommitmentReminders(). Fires
 * ESCALATE_AFTER_MINUTES after each commitment's due_at (deliberately not
 * layered on top of reminder_lead_minutes -- the escalation is "still open
 * past the actual deadline," not "past the heads-up"). Skips commitments
 * with no due date -- there's no fixed instant to escalate against -- and
 * kinds outside RING_KINDS.
 * AlarmManager has no "list what's pending" API reachable from here (unlike
 * expo-notifications' getAllScheduledNotificationsAsync, which Tier 1
 * uses), so previously scheduled ids and times are tracked in SecureStore
 * and anything not in the new set gets cancelled.
 *
 * A ring time that has already passed is never scheduled: Android would ring
 * at once, for something the app only just heard of. A ring that already
 * went off at that time is left alone, so it isn't cut short.
 *
 * @param {Array<{id: string, status: string, due_at: string|null, text: string, duration_minutes?: number|null}>} commitments
 * @param {number} [now] epoch ms
 */
export async function reconcileRingAlarms(commitments, now = Date.now()) {
  if (!isSupported()) return
  try {
    const enabled = await isRingEscalationEnabled()
    const previous = await getScheduled()

    const open = commitments.filter((c) => c.status === 'open' && c.due_at && RING_KINDS.has(c.kind))
    const nextEntries = enabled
      ? open.map((c) => ({
          id: numericRingId(c.id),
          commitmentId: c.id,
          title: 'Hyperfocus',
          body: ringBody(c),
          atMillis: new Date(c.due_at).getTime() + ESCALATE_AFTER_MINUTES * 60_000,
        }))
      : []
    const upcoming = nextEntries.filter((e) => e.atMillis > now)
    const wentOff = nextEntries.filter(
      (e) => e.atMillis <= now && [e.atMillis, null].includes(previous[e.id]),
    )
    const next = Object.fromEntries([...upcoming, ...wentOff].map((e) => [e.id, e.atMillis]))

    const toCancel = Object.keys(previous).filter((id) => !(id in next))
    for (const id of toCancel) {
      await cancelRing(Number(id))
    }
    for (const e of upcoming) {
      await scheduleRing(e.id, e.commitmentId, e.title, e.body, e.atMillis)
    }
    await setScheduled(next)
  } catch {
    // best-effort -- never let ring scheduling break the app
  }
}

/**
 * Wire up delivery of ring-screen Snooze/Done taps, both live (bridge
 * currently running) and queued (the app process was cold-started just to
 * show the ring, so nothing was listening yet). Reuses
 * notifications.js's applyReminderAction so both tiers share one Snooze/Done
 * code path. Call once at app init (after sign-in), mirroring
 * initNotificationActions(). Returns an unsubscribe function.
 */
export function initRingActionListener() {
  if (!isSupported()) return () => {}

  const subscription = RingAlarm.addListener('ringAction', (event) => {
    logRingAction(event)
    applyReminderAction(event.action, {
      id: notifId(event.commitmentId),
      commitmentId: event.commitmentId,
    })
  })

  RingAlarm.drainPendingRingActions()
    .then((actions) => {
      for (const a of actions || []) {
        logRingAction(a)
        applyReminderAction(a.action, { id: notifId(a.commitmentId), commitmentId: a.commitmentId })
      }
    })
    .catch(() => {
      // plugin unavailable -- ignore
    })

  return () => subscription.remove()
}

/** Usage log (ADR-0036): what the user did on the full-screen ring. */
function logRingAction(event) {
  const action = { DONE: 'done', SNOOZE: 'snooze' }[event?.action] ?? 'opened'
  track('reminder_response', { commitment_id: event?.commitmentId ?? null, kind: 'ring', action })
}
