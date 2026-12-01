/**
 * googleCalendar.js — link Google Calendar (read-only) from the app (ADR-0030).
 *
 * Same shape as googleLogin.js: Google blocks OAuth in embedded webviews, so
 * the consent screen opens in the system browser. The backend's
 * /calendar/connect/google/start hands back the consent URL with a signed
 * state naming this user (the browser has no bearer token to send), and the
 * backend's callback deep-links the outcome to:
 *   overwatch://calendar?calendar=connected
 *   overwatch://calendar?calendar_error=<code>
 */

import * as WebBrowser from 'expo-web-browser'

export const CALENDAR_REDIRECT = 'overwatch://calendar'

/**
 * Run the connect flow end to end.
 *
 * @param {() => Promise<{ auth_url: string }>} startConnect - asks the backend for the consent URL
 * @returns {Promise<void>} resolves once the backend stored the token
 * @throws {Error} message 'calendar_cancelled' when the user backs out, or the
 *   backend's calendar_error code (e.g. 'denied', 'scope_denied')
 */
export async function connectGoogleCalendar(startConnect) {
  const { auth_url: authUrl } = await startConnect()
  const result = await WebBrowser.openAuthSessionAsync(authUrl, CALENDAR_REDIRECT)
  if (result.type !== 'success' || !result.url) throw new Error('calendar_cancelled')

  const params = deepLinkParams(result.url)
  if (params.calendar === 'connected') return
  throw new Error(typeof params.calendar_error === 'string' ? params.calendar_error : 'calendar_failed')
}

/**
 * Query params of a deep link like overwatch://calendar?calendar=connected.
 * Parsed by hand: the redirect is a fixed shape the backend controls, and
 * this avoids depending on a URL polyfill.
 *
 * @param {string} url
 * @returns {Record<string, string>}
 */
export function deepLinkParams(url) {
  const query = url.split('?')[1]?.split('#')[0] ?? ''
  const params = {}
  for (const pair of query.split('&')) {
    if (!pair) continue
    const [key, value = ''] = pair.split('=')
    params[decodeURIComponent(key)] = decodeURIComponent(value.replace(/\+/g, ' '))
  }
  return params
}

// Plain-language copy for each failure code the callback can send back.
const ERROR_MESSAGES = {
  calendar_cancelled: 'Calendar wasn’t connected.',
  denied: 'Calendar wasn’t connected — access was declined.',
  scope_denied: 'Calendar access was left unticked on Google’s screen. Try again and allow it.',
  state_invalid: 'That link expired. Try connecting again.',
  missing_code_or_state: 'Google didn’t finish the hand-off. Try again.',
  exchange_failed: 'Google didn’t accept the connection. Try again.',
  store_failed: 'Couldn’t save the connection. Try again.',
}

/**
 * Human-readable message for a connect failure.
 *
 * @param {Error} err
 * @returns {string}
 */
export function calendarErrorMessage(err) {
  return ERROR_MESSAGES[err?.message] ?? 'Couldn’t connect your calendar. Try again.'
}
