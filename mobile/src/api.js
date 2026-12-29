/**
 * api.js — backend API client.
 *
 * Thin wrappers around fetch() for each endpoint. Ports frontend/src/api.js's
 * conventions (retry-on-network-error for GETs, 401 surfaced specially,
 * 204 -> null) but always uses bearer-token auth — unlike the web app there's
 * no cookie fallback here, since a native app never had a cookie jar shared
 * with the OAuth browser session in the first place.
 */

import { apiBase } from './lib/apiBase'
import { getStoredToken, setStoredToken, clearStoredToken } from './lib/auth'
import { googleLogin } from './lib/googleLogin'
import { connectGoogleCalendar } from './lib/googleCalendar'
import { getDeviceTimezone } from './lib/timezone'
import { isPreviewActive } from './preview/previewMode'
import { previewBackend } from './preview/previewBackend'
import { trackApiError } from './lib/usageLog'

const API_BASE = apiBase()

export { apiBase }

// A signed-out app asks /auth/me on every start; that 401 isn't a problem.
const QUIET_401_PATHS = ['/auth/me']

async function apiFetch(path, options = {}) {
  // Web preview (ADR-0030): answer from sample data, never the network.
  if (isPreviewActive()) return previewBackend.handle(path, options)

  const token = await getStoredToken()
  const authHeader = token ? { Authorization: `Bearer ${token}` } : {}

  const method = (options.method || 'GET').toUpperCase()
  const maxAttempts = method === 'GET' ? 3 : 1

  const started = Date.now()
  const report = (status, network) => {
    if (status === 401 && QUIET_401_PATHS.includes(path)) return
    trackApiError({ method, path, status, latencyMs: Date.now() - started, network })
  }

  let lastErr
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: {
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...authHeader,
          ...(options.headers || {}),
        },
      })

      if (!response.ok) {
        report(response.status, false)
        if (response.status === 401) {
          const err = new Error('Not signed in')
          err.status = 401
          throw err
        }
        const err = new Error(`HTTP ${response.status}: ${response.statusText}`)
        err.status = response.status
        err.detail = await errorDetail(response)
        throw err
      }
      if (response.status === 204) return null
      return await response.json()
    } catch (err) {
      const isNetworkError = err instanceof TypeError
      if (isNetworkError && attempt === maxAttempts) report(null, true)
      if (!isNetworkError || attempt === maxAttempts) throw err
      lastErr = err
      await new Promise((resolve) => setTimeout(resolve, attempt * 400))
    }
  }
  throw lastErr
}

// FastAPI's {detail: "<code>"} for a failed request, when it's a plain string.
async function errorDetail(response) {
  try {
    const body = await response.json()
    return typeof body?.detail === 'string' ? body.detail : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Commitments (todos)
// ---------------------------------------------------------------------------

export async function listCommitments(statusFilter = null) {
  const params = statusFilter ? `?status_filter=${statusFilter}` : ''
  return apiFetch(`/commitments${params}`)
}

// duration_minutes / focus make a commitment a timed block (ADR-0027):
// how long it runs from due_at (null = no length) and whether it's guarded
// against distractions.
// There's no section/tag field: the client never sets group_name (ADR-0023,
// ADR-0028), so the server keeps its default.
// The timezone tells the server which local day "today" is for a day task
// (ADR-0049).
export async function createCommitment({
  text,
  due_at = null,
  duration_minutes = null,
  focus = false,
  kind = null,
  must_do = false,
  due_on,
}) {
  // kind null lets the server infer it (ADR-0041); must_do stars today's
  // one must-do (ADR-0044); due_on, a day with no time, is sent only when given.
  return apiFetch(`/commitments${tzQuery()}`, {
    method: 'POST',
    body: JSON.stringify({ text, due_at, duration_minutes, focus, kind, must_do, due_on }),
  })
}

// Partial update. Note an explicit `duration_minutes: null` CLEARS the
// length on the server; leave the key out to keep it unchanged. The timezone
// is there because the next "every 4 days" counts from the local day it was
// done (ADR-0049).

export async function updateCommitment(id, changes) {
  return apiFetch(`/commitments/${id}${tzQuery()}`, {
    method: 'PATCH',
    body: JSON.stringify(changes),
  })
}

export async function deleteCommitment(id) {
  return apiFetch(`/commitments/${id}`, { method: 'DELETE' })
}

// ---------------------------------------------------------------------------
// Weekly goals (ADR-0026) — every call carries the device timezone, since
// "this week" is the user's local Monday-to-Sunday.
// ---------------------------------------------------------------------------

function tzQuery(timezone = getDeviceTimezone()) {
  return timezone ? `?timezone=${encodeURIComponent(timezone)}` : ''
}

export async function listGoals() {
  return apiFetch(`/goals${tzQuery()}`)
}

export async function createGoal({ text, target_count }) {
  return apiFetch(`/goals${tzQuery()}`, {
    method: 'POST',
    body: JSON.stringify({ text, target_count }),
  })
}

export async function updateGoal(id, changes) {
  return apiFetch(`/goals/${id}${tzQuery()}`, {
    method: 'PATCH',
    body: JSON.stringify(changes),
  })
}

export async function deleteGoal(id) {
  return apiFetch(`/goals/${id}`, { method: 'DELETE' })
}

export async function logGoal(id, amount = 1) {
  return apiFetch(`/goals/${id}/log${tzQuery()}`, {
    method: 'POST',
    body: JSON.stringify({ amount }),
  })
}

export async function undoGoalLog(id) {
  return apiFetch(`/goals/${id}/log${tzQuery()}`, { method: 'DELETE' })
}

/** decision: 'keep_going' | 'call_it_good' | null (take it back). */
export async function decideGoalWeek(id, decision) {
  return apiFetch(`/goals/${id}/week-decision${tzQuery()}`, {
    method: 'POST',
    body: JSON.stringify({ decision }),
  })
}

// ---------------------------------------------------------------------------
// Focus rules (ADR-0029) — the plan the device guards, the user's
// distraction targets, and outcome-only events. Detection stays on the
// device: nothing here ever carries which app or site was open.
// ---------------------------------------------------------------------------

export async function getFocusToday(timezone = getDeviceTimezone()) {
  return apiFetch(`/focus/today${tzQuery(timezone)}`)
}

export async function listFocusTargets() {
  return apiFetch('/focus/targets')
}

/** kind: 'android_package' | 'web_domain'; value: a bare package id or domain. */
export async function addFocusTarget({ kind, value }) {
  return apiFetch('/focus/targets', {
    method: 'POST',
    body: JSON.stringify({ kind, value }),
  })
}

export async function deleteFocusTarget(id) {
  return apiFetch(`/focus/targets/${id}`, { method: 'DELETE' })
}

/** outcome: 'went_back' | 'moved' | 'snoozed' | 'dismissed'; occurred_at: ISO string. */
export async function postFocusEvent({ block_id, outcome, occurred_at }) {
  return apiFetch('/focus/events', {
    method: 'POST',
    body: JSON.stringify({ block_id, outcome, occurred_at }),
  })
}

// ---------------------------------------------------------------------------
// Chat (AI capture — the primary way commitments should be created; see
// frontend/src/components/ChatBar.jsx for the reference web implementation
// this mirrors, incl. clarify_kind/clarify_options for tap-only chips)
// ---------------------------------------------------------------------------

/**
 * Send a chat message. `pendingPlan` is the day plan on screen that hasn't
 * been locked in yet (ADR-0040), so the reply can adjust or save it.
 */
export async function sendChatMessage(message, history = [], timezone = getDeviceTimezone(), pendingPlan = null) {
  const body = { message, history, timezone }
  if (pendingPlan?.length) body.pending_plan = pendingPlan
  return apiFetch('/chat', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** Lock in a proposed day plan: its task blocks become todos (ADR-0040). */
export async function lockDayPlan(blocks, timezone = getDeviceTimezone()) {
  return apiFetch('/chat/plan/lock', {
    method: 'POST',
    body: JSON.stringify({ blocks, timezone }),
  })
}

export async function getChatHistory(limit = 50) {
  return apiFetch(`/chat/history?limit=${limit}`)
}

export async function clearChatHistory() {
  return apiFetch('/chat/history', { method: 'DELETE' })
}

// ---------------------------------------------------------------------------
// Briefings & reflections
// ---------------------------------------------------------------------------

export async function getMorningBriefing({ forceRegenerate = false, timezone = getDeviceTimezone() } = {}) {
  const params = new URLSearchParams()
  if (forceRegenerate) params.set('force_regenerate', 'true')
  if (timezone) params.set('timezone', timezone)
  const qs = params.toString()
  return apiFetch(`/briefings/today${qs ? `?${qs}` : ''}`)
}

export async function getEveningReflection({ forceRegenerate = false, timezone = getDeviceTimezone() } = {}) {
  const params = new URLSearchParams()
  if (forceRegenerate) params.set('force_regenerate', 'true')
  if (timezone) params.set('timezone', timezone)
  const qs = params.toString()
  return apiFetch(`/reflections/today${qs ? `?${qs}` : ''}`)
}

// ---------------------------------------------------------------------------
// Google Calendar (read-only, ADR-0031)
// ---------------------------------------------------------------------------

/** Today's events on the device's clock, for the Today timeline. */
export async function getTodayCalendarEvents(timezone = getDeviceTimezone()) {
  return apiFetch(`/calendar/today${tzQuery(timezone)}`)
}

/** { connected: boolean } — has the user linked Google Calendar? */
export async function getCalendarConnection() {
  return apiFetch('/calendar/connection')
}

/** { auth_url } — Google's consent URL for this user and PKCE challenge. */
export async function startCalendarConnect(codeChallenge) {
  return apiFetch('/calendar/connect/google/start', {
    method: 'POST',
    body: JSON.stringify({ code_challenge: codeChallenge }),
  })
}

/** Finish the connect on this device: { code, state, code_verifier }. */
export async function completeCalendarConnect(body) {
  return apiFetch('/calendar/connect/google/complete', { method: 'POST', body: JSON.stringify(body) })
}

/** Open the system browser and link Google Calendar; resolves when linked. */
export async function connectCalendar() {
  return connectGoogleCalendar(startCalendarConnect, completeCalendarConnect)
}

/** Revoke and forget the stored calendar token. */
export async function disconnectCalendar() {
  return apiFetch('/calendar/disconnect', { method: 'POST' })
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/** Fetch the current signed-in user. Returns null (not throw) on 401. */
export async function getCurrentUser() {
  try {
    return await apiFetch('/auth/me')
  } catch (err) {
    if (err.status === 401) return null
    throw err
  }
}

/** Open the system browser, complete Google sign-in, store the token. */
export async function startGoogleLogin() {
  return googleLogin(API_BASE)
}

/** Clear the session — server-side cookie cleanup (harmless no-op for
 * bearer callers) plus the locally stored token. */
export async function logout() {
  try {
    await apiFetch('/auth/logout', { method: 'POST' })
  } finally {
    await clearStoredToken()
  }
}

export { getStoredToken, setStoredToken, clearStoredToken }
