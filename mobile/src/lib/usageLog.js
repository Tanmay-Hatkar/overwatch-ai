/**
 * usageLog.js — the app's private usage log (ADR-0035).
 *
 * Records what the developer does with the app (opens, screens, blocks,
 * nudges, reminders, onboarding, permissions) and what goes wrong in it
 * (exceptions, failed API calls, native module failures), and uploads it in
 * batches to the project's own backend (POST /usage/events) for a daily
 * review. No third-party analytics.
 *
 *   track(type, props)        queue an event (synchronous, never throws)
 *   trackOnce(key, ...)       queue it only the first time `key` is seen
 *   trackError / trackApiError / trackNativeError / trackPermission
 *   startUsageLog()           after sign-in: lifecycle, flush timer, errors
 *   flushUsageEvents()        upload what's queued (serialized)
 *   endUsageSession()         on sign-out: last upload, then forget the queue
 *
 * Never blocks the UI and never shows a failure: events go to an in-memory
 * queue that is saved to a file (usageStore.js), so they survive the app
 * being killed or offline, and upload later. Properties are short scalars
 * only; never chat text, plan text or what's on screen. The server's
 * server decides per account (GET /usage/settings): only the owner account
 * is logged. Off: the app drops its queue and stops collecting until a later
 * start finds it on. Nothing is recorded while signed out, and the on/off
 * answer is forgotten at sign-out so the next account must be asked again.
 *
 *   isUsageLogEnabled()          collecting right now?
 *   onUsageLogEnabledChange(fn)  hear when that answer changes
 */
import { AppState, Platform } from 'react-native'
import { apiBase } from './apiBase'
import { getStoredToken } from './auth'
import { isPreviewActive } from '../preview/previewMode'
import { readUsageState, writeUsageState } from './usageStore'

/** Events per upload (the server accepts up to 200). */
export const BATCH_SIZE = 100
/** Most events kept on the phone; the oldest go first. */
export const MAX_QUEUE = 1000
/** Most "already logged" keys remembered for trackOnce. */
export const MAX_SEEN = 500
/** Upload at least this often while the app is open. */
export const FLUSH_INTERVAL_MS = 60_000
/** Save the queue this long after the last change. */
export const PERSIST_DELAY_MS = 1000
/** Sign-out waits at most this long for the last upload. */
export const END_SESSION_TIMEOUT_MS = 3000
/** Longest ordinary string property (ids, package names, screens). */
export const MAX_PROP_LENGTH = 120
/** Longest error message / stack trace. */
export const MAX_MESSAGE_LENGTH = 500
export const MAX_STACK_LENGTH = 3000

const DETAIL_LIMITS = { message: MAX_MESSAGE_LENGTH, stack: MAX_STACK_LENGTH }
const UUID_SEGMENT = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi

let state = null // {queue, seen, enabled}, loaded on first use
let persistTimer = null
let flushing = null
let screen = null
let sessionActive = false
const permissionsLogged = new Map()
const enabledListeners = new Set()

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

function load() {
  if (!state) state = readUsageState()
  return state
}

function persistSoon() {
  if (persistTimer) return
  persistTimer = setTimeout(persistNow, PERSIST_DELAY_MS)
}

function persistNow() {
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = null
  try {
    if (state) writeUsageState(state)
  } catch {
    // the in-memory queue still uploads while the app runs
  }
}

/** A random event id; only has to be unique per user for idempotent retries. */
export function newEventId() {
  const random = () => Math.floor(Math.random() * 0x100000000).toString(36).padStart(7, '0')
  return `${Date.now().toString(36)}-${random()}${random()}${random()}`
}

/** Whether events are being collected right now (signed in, on for this account). */
export function isUsageLogEnabled() {
  return sessionActive && load().enabled && !isPreviewActive()
}

/**
 * Call `listener(enabled)` whenever isUsageLogEnabled() may have changed.
 *
 * @returns {() => void} unsubscribe
 */
export function onUsageLogEnabledChange(listener) {
  enabledListeners.add(listener)
  return () => enabledListeners.delete(listener)
}

function notifyEnabled() {
  const enabled = isUsageLogEnabled()
  for (const listener of enabledListeners) {
    try {
      listener(enabled)
    } catch {
      // a listener must not break logging
    }
  }
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

/**
 * Flat, short, scalar properties: drops undefined/objects, trims strings.
 * `message` and `stack` may run longer (errors only; the server checks).
 */
export function cleanProperties(properties = {}) {
  const out = {}
  for (const [key, value] of Object.entries(properties)) {
    if (value === undefined || (value !== null && typeof value === 'object')) continue
    if (typeof value === 'number' && !Number.isFinite(value)) continue
    out[key] = typeof value === 'string' ? value.slice(0, DETAIL_LIMITS[key] ?? MAX_PROP_LENGTH) : value
  }
  return out
}

/**
 * Queue one event. Synchronous and silent; a no-op while the log is off
 * or in the web preview.
 *
 * @param {string} type one of the server's UsageEventType names
 * @param {object} [properties] short scalars only
 * @param {Date|number|string} [occurredAt] defaults to now
 */
export function track(type, properties = {}, occurredAt = Date.now()) {
  try {
    if (!isUsageLogEnabled()) return
    const s = load()
    s.queue.push({
      id: newEventId(),
      type,
      occurred_at: new Date(occurredAt).toISOString(),
      properties: cleanProperties(properties),
    })
    if (s.queue.length > MAX_QUEUE) s.queue.splice(0, s.queue.length - MAX_QUEUE)
    persistSoon()
    if (s.queue.length >= BATCH_SIZE) flushUsageEvents()
  } catch {
    // never let logging break the app
  }
}

/**
 * Queue an event only the first time `key` is seen on this device, e.g.
 * "block b1 starting at 14:00" or "reminder r1 delivered".
 *
 * @returns {boolean} whether it was queued
 */
export function trackOnce(key, type, properties = {}, occurredAt = Date.now()) {
  if (!isUsageLogEnabled()) return false
  const s = load()
  if (s.seen.includes(key)) return false
  s.seen.push(key)
  if (s.seen.length > MAX_SEEN) s.seen.splice(0, s.seen.length - MAX_SEEN)
  track(type, properties, occurredAt)
  return true
}

/** Remember which screen is showing, for error context. */
export function setCurrentScreen(name) {
  screen = name || null
}

/** Log a screen view when the screen changed. */
export function trackScreen(name) {
  if (!name || name === screen) return
  setCurrentScreen(name)
  track('screen_viewed', { screen: name })
}

/**
 * A JS exception or unhandled rejection, with its stack and the screen.
 *
 * @param {unknown} error
 * @param {{kind?: string, fatal?: boolean}} [context]
 */
export function trackError(error, { kind = 'exception', fatal = false } = {}) {
  const err = error instanceof Error ? error : new Error(String(error))
  track('client_error', {
    kind,
    fatal,
    screen,
    name: err.name,
    message: err.message,
    stack: err.stack || null,
  })
}

/** "/commitments/3f2a…?x=1" -> "/commitments/:id": no query, no ids. */
export function endpointName(path) {
  return String(path || '').split('?')[0].replace(UUID_SEGMENT, '/:id')
}

/**
 * A failed API call.
 *
 * @param {{method: string, path: string, status?: number|null, latencyMs: number, network?: boolean}} call
 */
export function trackApiError({ method, path, status = null, latencyMs, network = false }) {
  track('api_error', {
    method: (method || 'GET').toUpperCase(),
    endpoint: endpointName(path),
    status,
    network,
    latency_ms: Math.round(latencyMs),
    screen,
  })
}

/** A native module call that failed (focus guard, notifications, ring alarm). */
export function trackNativeError(module, operation, error) {
  const err = error instanceof Error ? error : new Error(String(error))
  track('native_error', { module, operation, message: `${err.name}: ${err.message}`, screen })
}

/**
 * A permission's state; logged when it differs from what this app run
 * last logged for it, so checking on every screen visit doesn't flood.
 */
export function trackPermission(permission, granted, extra = {}) {
  if (!isUsageLogEnabled() || permissionsLogged.get(permission) === granted) return
  permissionsLogged.set(permission, granted)
  track('permission_result', { permission, granted, ...extra })
}

// ---------------------------------------------------------------------------
// Uploading
// ---------------------------------------------------------------------------

/**
 * The native guard module on Android, else null. Required lazily so this
 * module stays importable anywhere (it is imported by api.js).
 */
function focusGuardModule() {
  if (Platform?.OS !== 'android') return null
  try {
    return require('../../modules/focus-guard').default ?? null
  } catch {
    return null
  }
}

/** Pull what the Android guard queued (distractions, nudges, its errors). */
async function drainNative() {
  const guard = focusGuardModule()
  if (!guard) return
  let entries = []
  try {
    entries = JSON.parse((await guard.drainUsageEvents()) || '[]')
  } catch {
    return
  }
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry?.type && Number.isFinite(entry.at)) track(entry.type, entry.properties || {}, entry.at)
  }
}

async function setNativeEnabled(enabled) {
  const guard = focusGuardModule()
  if (!guard) return
  try {
    await guard.setUsageLogEnabled(enabled)
  } catch {
    // the guard simply won't add its events
  }
}

/** Switch collection off: forget the queue and tell the native side. */
async function disable() {
  const s = load()
  s.enabled = false
  s.queue = []
  persistNow()
  notifyEnabled()
  await setNativeEnabled(false)
}

async function post(path, token, body) {
  return fetch(`${apiBase()}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
}

/**
 * Upload batches until the queue is empty or a batch can't go now.
 * Kept for later: no session, offline, 401, 5xx. Dropped: any other
 * answer (a 4xx means the batch itself is bad and would never succeed).
 */
async function flushOnce() {
  if (!isUsageLogEnabled()) return
  await drainNative()
  // Save first, so events (including ones just drained from native) survive
  // the app being killed mid-upload.
  persistNow()
  const s = load()
  while (s.enabled && s.queue.length) {
    const token = await getStoredToken()
    if (!token) return
    const batch = s.queue.slice(0, BATCH_SIZE)
    let response
    try {
      response = await post('/usage/events', token, { events: batch })
    } catch {
      return
    }
    if (response.status === 401 || response.status >= 500) return
    const result = response.ok ? await response.json().catch(() => null) : null
    if (result?.enabled === false) return disable()
    const sent = new Set(batch.map((e) => e.id))
    s.queue = s.queue.filter((e) => !sent.has(e.id))
    persistNow()
  }
}

/**
 * Upload what's queued. Overlapping calls share one run, so an event is
 * never sent twice at once. Never rejects.
 *
 * @returns {Promise<void>}
 */
export function flushUsageEvents() {
  if (!flushing) {
    flushing = flushOnce()
      .catch(() => {})
      .finally(() => {
        flushing = null
      })
  }
  return flushing
}

/** Ask the server whether to collect; unreachable keeps the last answer. */
async function refreshEnabled() {
  const token = await getStoredToken()
  if (!token) return
  try {
    const response = await post('/usage/settings', token)
    if (!response.ok) return
    const { enabled } = await response.json()
    if (enabled === false) return disable()
    if (enabled === true && !load().enabled) {
      load().enabled = true
      persistNow()
      notifyEnabled()
    }
  } catch {
    // offline: keep the last known setting
  }
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

/**
 * Report JS exceptions (chaining React Native's own handler) and, in
 * release builds, unhandled promise rejections. Returns an uninstaller.
 */
export function installErrorHandlers() {
  const errorUtils = globalThis.ErrorUtils
  const previous = errorUtils?.getGlobalHandler?.()
  errorUtils?.setGlobalHandler?.((error, isFatal) => {
    trackError(error, { kind: 'exception', fatal: !!isFatal })
    if (isFatal) persistNow()
    previous?.(error, isFatal)
  })
  // Hermes' tracker replaces RN's dev-only LogBox warning, so release only.
  const hermes = globalThis.HermesInternal
  if (!__DEV__ && hermes?.enablePromiseRejectionTracker) {
    hermes.enablePromiseRejectionTracker({
      allRejections: true,
      onUnhandled: (_id, error) => trackError(error, { kind: 'unhandled_rejection' }),
      onHandled: () => {},
    })
  }
  return () => {
    if (previous) errorUtils?.setGlobalHandler?.(previous)
  }
}

/**
 * Start logging for the signed-in user: ask the server whether this account
 * is logged, set the native half to match, log the launch, and upload on a
 * timer and whenever the app goes to the background. Returns a stop function.
 */
export function startUsageLog() {
  if (isPreviewActive()) return () => {}
  load()
  sessionActive = true
  notifyEnabled()
  const openedAt = Date.now()
  refreshEnabled().then(() => {
    track('app_opened', { source: 'launch' }, openedAt)
    setNativeEnabled(isUsageLogEnabled())
    flushUsageEvents()
  })
  let appState = AppState?.currentState
  const subscription = AppState?.addEventListener?.('change', (next) => {
    if (next === 'active' && appState !== 'active') track('app_opened', { source: 'foreground' })
    if (next === 'background' && appState !== 'background') {
      track('app_backgrounded')
      persistNow()
      flushUsageEvents()
    }
    appState = next
  })
  const timer = setInterval(flushUsageEvents, FLUSH_INTERVAL_MS)
  return () => {
    subscription?.remove()
    clearInterval(timer)
    persistNow()
  }
}

/**
 * Sign-out: try a last upload (briefly), then stop recording, forget this
 * account's queue and on/off answer, and stop the native half, so nothing
 * is recorded while signed out or sent under the next account.
 */
export async function endUsageSession() {
  await Promise.race([
    flushUsageEvents(),
    new Promise((resolve) => setTimeout(resolve, END_SESSION_TIMEOUT_MS)),
  ])
  sessionActive = false
  const s = load()
  s.queue = []
  s.enabled = false
  persistNow()
  notifyEnabled()
  permissionsLogged.clear()
  screen = null
  await setNativeEnabled(false)
}

/** Test hook: forget in-memory state; `signedIn` marks a session as started. */
export function __resetForTests({ signedIn = true } = {}) {
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = null
  state = null
  flushing = null
  screen = null
  sessionActive = signedIn
  permissionsLogged.clear()
  enabledListeners.clear()
}
