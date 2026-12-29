/**
 * focusGuard.js — the JS side of the Android distraction guard (ADR-0034).
 *
 * The native FocusGuard module (modules/focus-guard) runs an accessibility
 * service that reads only the foreground app's package name and checks it
 * against a cached plan with the same rule as the backend's
 * focus_rules.py. This file:
 *
 *  - keeps the user's consent (the in-app disclosure must be accepted
 *    before anything is switched on);
 *  - turns GET /focus/today, plus the coming days' blocks (guardDays.js,
 *    ADR-0046), into the plan the native side evaluates (toNativePlan) and
 *    hands it over (syncFocusPlan);
 *  - posts answered nudges to POST /focus/events — outcome only — with a
 *    small retry outbox for when the phone is offline;
 *  - relays "Move it" to the Today screen, which opens the block's edit
 *    sheet.
 *
 * Android-only. Everywhere else every call is a harmless no-op.
 */
import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import FocusGuard from '../../modules/focus-guard'
import { addFocusTarget, deleteFocusTarget, getFocusToday, listCommitments, postFocusEvent } from '../api'
import { guardedBlocksAfter } from './guardDays'
import { defaultsToAdd, isTestBlockId, testBlock } from './guardReadiness'
import { flushUsageEvents, track, trackNativeError, trackPermission } from './usageLog'

/** Bump when the disclosure text changes materially, so users see it again. */
export const DISCLOSURE_VERSION = '1'

/** A "moved" answer older than this doesn't open the edit sheet on a later app start. */
export const MOVE_FRESH_MS = 10 * 60_000

/** Most answered nudges kept for retry while offline. */
export const OUTBOX_LIMIT = 50

export const ANDROID_PACKAGE = 'android_package'

const CONSENT_KEY = 'ow.focusGuard.consent'
const OUTBOX_KEY = 'ow.focusGuard.outbox'

/** True on Android builds that include the native module. */
export function isFocusGuardSupported() {
  return Platform.OS === 'android' && FocusGuard != null
}

// ---------------------------------------------------------------------------
// Consent
// ---------------------------------------------------------------------------

/** Has the user accepted the current disclosure? */
export async function hasConsent() {
  if (!isFocusGuardSupported()) return false
  try {
    return (await SecureStore.getItemAsync(CONSENT_KEY)) === DISCLOSURE_VERSION
  } catch {
    return false
  }
}

/**
 * Record the user's "Agree" on the disclosure screen and switch the guard
 * on natively. The accessibility service itself still has to be enabled
 * by the user in Android settings.
 */
export async function grantConsent() {
  if (!isFocusGuardSupported()) return
  try {
    await SecureStore.setItemAsync(CONSENT_KEY, DISCLOSURE_VERSION)
    await FocusGuard.setEnabled(true)
  } catch (err) {
    // best-effort: the screen re-checks consent on its next visit
    trackNativeError('focus_guard', 'grantConsent', err)
  }
  await syncFocusPlan()
}

/** Withdraw consent: stop evaluating immediately and forget the cached plan. */
export async function withdrawConsent() {
  if (!isFocusGuardSupported()) return
  track('permission_result', { permission: 'focus_guard_disclosure', granted: false, via: 'turned_off' })
  try {
    await SecureStore.deleteItemAsync(CONSENT_KEY)
  } catch {
    // ignore
  }
  try {
    await FocusGuard.setEnabled(false)
  } catch (err) {
    trackNativeError('focus_guard', 'setEnabled', err)
  }
  await clearFocusPlan()
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

/** Bumped by every clear, so a sync started before it never writes its plan back. */
let planGeneration = 0

/** Order in which syncs started, so a slow response never replaces a newer plan. */
let lastSyncStarted = 0
let lastSyncApplied = 0

let syncedPlan = null
const planListeners = new Set()

function publishPlan(plan) {
  syncedPlan = plan
  planListeners.forEach((fn) => fn(plan))
}

/**
 * Follow today's plan from the latest sync: {day, blocks} without the coming
 * days or any guard test, or null while it isn't known (not synced yet, last sync failed, cleared).
 * The current value is delivered at once. Returns an unsubscribe function.
 */
export function subscribeFocusPlan(fn) {
  planListeners.add(fn)
  fn(syncedPlan)
  return () => planListeners.delete(fn)
}

/**
 * Forget the cached plan so the guard stops nudging, e.g. on sign-out.
 * Consent stays: it belongs to the device, and the next sign-in syncs that
 * account's plan.
 *
 * @returns {Promise<void>}
 */
export async function clearFocusPlan() {
  planGeneration += 1
  activeTest = null
  publishPlan(null)
  if (!isFocusGuardSupported()) return
  try {
    await FocusGuard.clearPlan()
  } catch (err) {
    trackNativeError('focus_guard', 'clearPlan', err)
  }
}

/**
 * GET /focus/today -> the plan the native evaluator reads: guarded blocks as
 * epoch-ms windows plus the user's android_package targets. Web domains are
 * for the browser extension and are left out.
 *
 * @param {{blocks?: Array, targets?: Array}} today
 * @returns {{blocks: Array<{id: string, text: string, reminderPhrase: string|null, startMillis: number, endMillis: number}>, packages: string[]}}
 */
export function toNativePlan(today) {
  const blocks = (today?.blocks || [])
    .map((b) => ({
      id: b.id,
      text: b.text || '',
      reminderPhrase: b.reminder_phrase || null,
      startMillis: Date.parse(b.start),
      endMillis: Date.parse(b.end),
    }))
    .filter((b) => b.id && Number.isFinite(b.startMillis) && Number.isFinite(b.endMillis) && b.endMillis > b.startMillis)
  const packages = androidTargets(today?.targets).map((t) => t.value)
  return { blocks, packages }
}

/** Only the user's android_package targets. */
export function androidTargets(targets) {
  return (targets || []).filter((t) => t.kind === ANDROID_PACKAGE)
}

/**
 * Fetch the plan for today and the coming days and hand it to the native
 * guard, so blocks are guarded on days the app isn't opened (ADR-0046). No-op
 * without consent. Best-effort: if either request fails, the previous plan,
 * with the days it already covers, stays in force.
 * Dropped if the plan is cleared (sign-out, withdrawn consent) mid-fetch, or
 * if a sync started later has already handed over its plan.
 *
 * @returns {Promise<boolean>} true when the native guard now holds this plan or a newer one
 */
export async function syncFocusPlan() {
  const generation = planGeneration
  const order = ++lastSyncStarted
  if (!(await hasConsent())) return false
  let today
  let commitments
  try {
    ;[today, commitments] = await Promise.all([getFocusToday(), listCommitments('open')])
  } catch {
    // offline or server error (api.js logs it) -- keep guarding with the cached plan
    if (generation === planGeneration && order > lastSyncApplied) publishPlan(null)
    return false
  }
  if (generation !== planGeneration) return false
  if (order < lastSyncApplied) return true
  lastSyncApplied = order
  const plan = toNativePlan(today)
  const comingDays = toNativePlan({ blocks: guardedBlocksAfter(commitments, today.day) })
  try {
    const guarded = { ...plan, blocks: [...plan.blocks, ...comingDays.blocks] }
    await FocusGuard.setPlan(JSON.stringify(withTestBlock(guarded)))
    if (generation === planGeneration && order === lastSyncApplied) publishPlan({ day: today.day, blocks: plan.blocks })
    return true
  } catch (err) {
    trackNativeError('focus_guard', 'setPlan', err)
    if (generation === planGeneration && order === lastSyncApplied) publishPlan(null)
    return false
  }
}

// ---------------------------------------------------------------------------
// Guard test ("Test the guard" on the Today card)
// ---------------------------------------------------------------------------

let activeTest = null
const testAnswerListeners = new Set()

/**
 * Hear how a guard test's popup was answered (its outcome string), which is
 * also proof that it appeared. Returns an unsubscribe function.
 */
export function subscribeGuardTestAnswers(fn) {
  testAnswerListeners.add(fn)
  return () => testAnswerListeners.delete(fn)
}

/** Add a still-running test block to a plan, so a plan sync never cancels the test. */
function withTestBlock(plan, now = Date.now()) {
  if (!activeTest || activeTest.endMillis <= now) return plan
  return { ...plan, blocks: [...plan.blocks, activeTest] }
}

/**
 * Start a short guarded block on this phone only: opening any app on the
 * distraction list now shows the nudge. Nothing is sent to the server.
 *
 * @param {number} [now]
 * @returns {Promise<boolean>} true if the test plan was handed to the guard
 */
export async function startGuardTest(now = Date.now()) {
  if (!isFocusGuardSupported()) return false
  const previous = activeTest
  activeTest = testBlock(now)
  const ok = await syncFocusPlan()
  if (!ok) activeTest = previous
  return ok
}

/**
 * Put the guard back on the real plan once a test is answered. A newer test
 * started since then keeps running. If the sync fails, the native test block
 * still ends by itself after TEST_BLOCK_MS.
 *
 * @param {Array<{blockId: string}>} answers answered test nudges
 * @returns {Promise<boolean>} syncFocusPlan's result
 */
function endAnsweredTest(answers) {
  if (answers.some((a) => a.blockId === activeTest?.id)) activeTest = null
  return syncFocusPlan()
}

// ---------------------------------------------------------------------------
// Distracting apps
// ---------------------------------------------------------------------------

/** Launchable apps ({packageName, label}) for the picker; [] when unavailable. */
export async function listLaunchableApps() {
  if (!isFocusGuardSupported()) return []
  try {
    return (await FocusGuard.listLaunchableApps()) || []
  } catch (err) {
    trackNativeError('focus_guard', 'listLaunchableApps', err)
    return []
  }
}

/**
 * Add the common distraction apps (guardReadiness.js) that are
 * installed and not yet chosen. Editable afterwards on the guard screen.
 *
 * @param {Array<{id: string, kind: string, value: string}>} targets current targets
 * @returns {Promise<Array>} the updated targets list; unchanged when none
 *   of them is installed
 * @throws when an app can't be saved; the ones saved before it are still synced
 */
export async function addDefaultDistractions(targets) {
  const installed = await listLaunchableApps()
  const chosen = androidTargets(targets).map((t) => t.value)
  let next = targets
  try {
    for (const pkg of defaultsToAdd(installed, chosen)) {
      next = await setAppDistracting(pkg, true, next)
    }
  } finally {
    await syncFocusPlan()
  }
  return next
}

/**
 * Mark or unmark an app as distracting via the focus targets API.
 *
 * @param {string} packageName
 * @param {boolean} distracting
 * @param {Array<{id: string, kind: string, value: string}>} targets current targets
 * @returns {Promise<Array>} the updated targets list
 */
export async function setAppDistracting(packageName, distracting, targets) {
  const existing = androidTargets(targets).find((t) => t.value === packageName)
  if (distracting && !existing) {
    const created = await addFocusTarget({ kind: ANDROID_PACKAGE, value: packageName })
    return [...targets, created]
  }
  if (!distracting && existing) {
    await deleteFocusTarget(existing.id)
    return targets.filter((t) => t.id !== existing.id)
  }
  return targets
}

// ---------------------------------------------------------------------------
// Accessibility service state
// ---------------------------------------------------------------------------

/**
 * The guard's service as Android sees it (ADR-0047). Its switch in the
 * Accessibility settings (`enabled`) can stay on after the phone has stopped
 * the service, so `running` is reported apart. `popupBlockedAt` is when the
 * phone last kept a popup from appearing, 0 when the latest one appeared.
 *
 * @returns {Promise<{enabled: boolean, running: boolean, popupBlockedAt: number}>}
 */
export async function guardServiceStatus() {
  const off = { enabled: false, running: false, popupBlockedAt: 0 }
  if (!isFocusGuardSupported()) return off
  try {
    const status = await FocusGuard.getServiceStatus()
    trackPermission('accessibility_service', !!status.enabled)
    return status
  } catch (err) {
    trackNativeError('focus_guard', 'getServiceStatus', err)
    return off
  }
}

/**
 * Open one of the settings pages phoneSettings.js names.
 *
 * @param {'popups'|'battery'|'notifications'|'autostart'|'quick_ball'} page
 * @returns {Promise<boolean>} false when the phone has no page to open
 */
export async function openPhoneSettings(page) {
  if (!isFocusGuardSupported()) return false
  try {
    return await FocusGuard.openPhoneSettings(page)
  } catch (err) {
    trackNativeError('focus_guard', 'openPhoneSettings', err)
    return false
  }
}

/** Open this app's Android App info page (where "Allow restricted settings" lives). */
export async function openAppSettings() {
  if (!isFocusGuardSupported()) return
  try {
    await FocusGuard.openAppSettings()
  } catch (err) {
    trackNativeError('focus_guard', 'openAppSettings', err)
  }
}

export async function openAccessibilitySettings() {
  if (!isFocusGuardSupported()) return
  try {
    await FocusGuard.openAccessibilitySettings()
  } catch (err) {
    trackNativeError('focus_guard', 'openAccessibilitySettings', err)
  }
}

// ---------------------------------------------------------------------------
// "Move it" requests (native nudge -> Today screen's edit sheet)
// ---------------------------------------------------------------------------

let pendingMove = null
const moveListeners = new Set()

/** Ask the Today screen to open the edit sheet for `blockId`. */
export function requestMove(blockId) {
  pendingMove = blockId
  moveListeners.forEach((fn) => fn(blockId))
}

/**
 * Subscribe to move requests. A request made before subscribing is
 * delivered at once (cold start: the answer was drained before Today
 * mounted). Returns an unsubscribe function.
 */
export function subscribeMoveRequests(fn) {
  moveListeners.add(fn)
  if (pendingMove) fn(pendingMove)
  return () => moveListeners.delete(fn)
}

/** Mark the pending move request as handled. */
export function clearMoveRequest() {
  pendingMove = null
}

// ---------------------------------------------------------------------------
// Answered nudges -> POST /focus/events
// ---------------------------------------------------------------------------

async function readOutbox() {
  try {
    const raw = await SecureStore.getItemAsync(OUTBOX_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

async function writeOutbox(events) {
  try {
    await SecureStore.setItemAsync(OUTBOX_KEY, JSON.stringify(events.slice(-OUTBOX_LIMIT)))
  } catch {
    // ignore -- worst case an outcome is lost
  }
}

/** Retry later only when the request never got an answer, or the server failed. */
function isRetryable(err) {
  return err instanceof TypeError || (typeof err?.status === 'number' && err.status >= 500)
}

/** The API body for a native answer: exactly {block_id, outcome, occurred_at}. */
export function toFocusEvent(answer) {
  return {
    block_id: answer.blockId,
    outcome: answer.outcome,
    occurred_at: new Date(answer.occurredAt).toISOString(),
  }
}

let flushing = Promise.resolve()

/**
 * Drain answered nudges from the native queue, post them (plus anything
 * left in the offline outbox), and open "Move it" for a fresh moved answer.
 * Serialized, so overlapping calls never post the same event twice.
 *
 * @param {{now?: number}} [options]
 * @returns {Promise<void>}
 */
export function flushAnsweredNudges({ now = Date.now() } = {}) {
  flushing = flushing.then(() => flushOnce(now)).catch(() => {})
  return flushing
}

async function flushOnce(now) {
  let drained = []
  try {
    drained = (await FocusGuard.drainAnsweredNudges()) || []
  } catch (err) {
    trackNativeError('focus_guard', 'drainAnsweredNudges', err)
    drained = []
  }
  // The guard test's block isn't a real commitment: its answers only tell the
  // Today card the popup worked. They are never posted and open no edit sheet.
  const real = drained.filter((a) => !isTestBlockId(a.blockId))
  const testAnswers = drained.filter((a) => isTestBlockId(a.blockId))
  testAnswers.forEach((a) => testAnswerListeners.forEach((fn) => fn(a.outcome)))
  if (testAnswers.length) endAnsweredTest(testAnswers)

  const fresh = real.filter((a) => a.outcome === 'moved' && now - a.occurredAt <= MOVE_FRESH_MS)
  if (fresh.length) requestMove(fresh[fresh.length - 1].blockId)

  const queue = [...(await readOutbox()), ...real.map(toFocusEvent)]
  if (!queue.length) return
  // Persist before posting, so answers just drained from native survive the
  // app being killed mid-flush.
  if (real.length) await writeOutbox(queue)
  const keep = []
  for (const event of queue) {
    try {
      await postFocusEvent(event)
    } catch (err) {
      if (isRetryable(err)) keep.push(event)
    }
  }
  await writeOutbox(keep)
}

/**
 * Start relaying nudge answers: drain anything queued while the app was
 * closed, then drain again whenever the native side signals a new answer.
 * Also refreshes the cached plan. Call once after sign-in. Returns an
 * unsubscribe function.
 */
export function initFocusGuard() {
  if (!isFocusGuardSupported()) return () => {}
  const subscription = FocusGuard.addListener('nudgeAnswered', () => {
    flushAnsweredNudges()
    // The answer's usage-log entry (response, time to respond) goes up too.
    flushUsageEvents()
  })
  flushAnsweredNudges()
  syncFocusPlan()
  return () => subscription.remove()
}

/** Test hook: reset module state between tests. */
export function __resetForTests() {
  pendingMove = null
  activeTest = null
  syncedPlan = null
  planListeners.clear()
  moveListeners.clear()
  testAnswerListeners.clear()
  flushing = Promise.resolve()
}
