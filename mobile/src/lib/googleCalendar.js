/**
 * googleCalendar.js — link Google Calendar (read-only) from the app (ADR-0031).
 *
 * Google blocks OAuth in embedded webviews, so the consent screen opens in
 * the system browser. The flow is bound to this device with PKCE (RFC 7636,
 * S256): a fresh code_verifier stays in memory here, and only its challenge
 * goes to /calendar/connect/google/start, which hands back the consent URL.
 * The backend's callback deep-links Google's answer back:
 *   hyperfocus://calendar?code=<code>&state=<state>
 *   hyperfocus://calendar?calendar_error=<code>
 * and this device finishes with POST /calendar/connect/google/complete
 * carrying the verifier — so a forwarded consent link can't connect someone
 * else's calendar to the sender's account.
 */

import * as Crypto from 'expo-crypto'
import * as WebBrowser from 'expo-web-browser'

export const CALENDAR_REDIRECT = 'hyperfocus://calendar'

// 32 random bytes as hex: 64 chars, inside RFC 7636's 43–128 unreserved range.
const VERIFIER_BYTES = 32

/**
 * A fresh PKCE code_verifier.
 *
 * @returns {string}
 */
export function createCodeVerifier() {
  return Array.from(Crypto.getRandomBytes(VERIFIER_BYTES), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The S256 code_challenge for a verifier: base64url(SHA-256(verifier)), unpadded.
 *
 * @param {string} verifier
 * @returns {Promise<string>}
 */
export async function codeChallengeFor(verifier) {
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  })
  return digest.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * Run the connect flow end to end.
 *
 * @param {(codeChallenge: string) => Promise<{ auth_url: string }>} startConnect -
 *   asks the backend for the consent URL
 * @param {(body: { code: string, state: string, code_verifier: string }) => Promise<unknown>} completeConnect -
 *   asks the backend to exchange the code and store the token
 * @returns {Promise<void>} resolves once the backend stored the token
 * @throws {Error} message 'calendar_cancelled' when the user backs out, or the
 *   backend's error code (e.g. 'denied', 'scope_denied')
 */
export async function connectGoogleCalendar(startConnect, completeConnect) {
  const verifier = createCodeVerifier()
  const { auth_url: authUrl } = await startConnect(await codeChallengeFor(verifier))
  const result = await WebBrowser.openAuthSessionAsync(authUrl, CALENDAR_REDIRECT)
  if (result.type !== 'success' || !result.url) throw new Error('calendar_cancelled')

  const params = deepLinkParams(result.url)
  if (typeof params.calendar_error === 'string') throw new Error(params.calendar_error)
  if (!params.code || !params.state) throw new Error('calendar_failed')
  try {
    await completeConnect({ code: params.code, state: params.state, code_verifier: verifier })
  } catch (err) {
    if (typeof err?.detail === 'string') throw new Error(err.detail)
    throw err
  }
}

/**
 * Query params of a deep link like hyperfocus://calendar?code=…&state=….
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
