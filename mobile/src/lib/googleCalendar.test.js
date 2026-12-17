import { describe, it, expect, jest, beforeEach } from '@jest/globals'

jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }))
// Node's real crypto stands in for the native module.
jest.mock('expo-crypto', () => {
  const nodeCrypto = require('crypto')
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    CryptoEncoding: { BASE64: 'base64' },
    getRandomBytes: (n) => new Uint8Array(nodeCrypto.randomBytes(n)),
    digestStringAsync: async (_algorithm, data) => nodeCrypto.createHash('sha256').update(data).digest('base64'),
  }
})

import * as WebBrowser from 'expo-web-browser'
import {
  CALENDAR_REDIRECT,
  calendarErrorMessage,
  codeChallengeFor,
  connectGoogleCalendar,
  createCodeVerifier,
  deepLinkParams,
} from './googleCalendar'

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth?x=1'
const start = jest.fn(() => Promise.resolve({ auth_url: AUTH_URL }))
const complete = jest.fn(() => Promise.resolve(null))
const backFromGoogle = (query) =>
  WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: `hyperfocus://calendar?${query}` })

beforeEach(() => {
  start.mockClear()
  complete.mockReset()
  complete.mockResolvedValue(null)
  WebBrowser.openAuthSessionAsync.mockReset()
})

describe('PKCE', () => {
  it('derives the S256 challenge from RFC 7636 Appendix B', async () => {
    await expect(codeChallengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).resolves.toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    )
  })

  it('makes a fresh verifier in RFC 7636\'s allowed shape each time', () => {
    const a = createCodeVerifier()
    expect(a).toMatch(/^[A-Za-z0-9._~-]{43,128}$/)
    expect(createCodeVerifier()).not.toBe(a)
  })
})

describe('connectGoogleCalendar', () => {
  it('sends only the challenge, then finishes on this device with the matching verifier', async () => {
    backFromGoogle('code=4%2F0abc&state=signed.state')
    await expect(connectGoogleCalendar(start, complete)).resolves.toBeUndefined()

    expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledWith(AUTH_URL, CALENDAR_REDIRECT)
    const [challenge] = start.mock.calls[0]
    const body = complete.mock.calls[0][0]
    expect(body).toMatchObject({ code: '4/0abc', state: 'signed.state' })
    expect(challenge).not.toBe(body.code_verifier)
    await expect(codeChallengeFor(body.code_verifier)).resolves.toBe(challenge)
  })

  it('throws the callback error code without finishing', async () => {
    backFromGoogle('calendar_error=denied')
    await expect(connectGoogleCalendar(start, complete)).rejects.toThrow('denied')
    expect(complete).not.toHaveBeenCalled()
  })

  it('throws the backend error code when finishing fails', async () => {
    backFromGoogle('code=c&state=s')
    complete.mockRejectedValue(Object.assign(new Error('HTTP 400: Bad Request'), { detail: 'scope_denied' }))
    await expect(connectGoogleCalendar(start, complete)).rejects.toThrow('scope_denied')
  })

  it('passes other finishing failures through', async () => {
    backFromGoogle('code=c&state=s')
    complete.mockRejectedValue(new Error('Not signed in'))
    await expect(connectGoogleCalendar(start, complete)).rejects.toThrow('Not signed in')
  })

  it('throws calendar_cancelled when the browser is closed', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'cancel' })
    await expect(connectGoogleCalendar(start, complete)).rejects.toThrow('calendar_cancelled')
    expect(complete).not.toHaveBeenCalled()
  })

  it('throws calendar_failed on an unexpected redirect', async () => {
    backFromGoogle('state=s')
    await expect(connectGoogleCalendar(start, complete)).rejects.toThrow('calendar_failed')
    expect(complete).not.toHaveBeenCalled()
  })

  it('does not open the browser when the backend refuses to start', async () => {
    const failing = jest.fn(() => Promise.reject(new Error('HTTP 503: Service Unavailable')))
    await expect(connectGoogleCalendar(failing, complete)).rejects.toThrow('HTTP 503')
    expect(WebBrowser.openAuthSessionAsync).not.toHaveBeenCalled()
  })
})

describe('calendarErrorMessage', () => {
  it('explains known codes in plain words', () => {
    expect(calendarErrorMessage(new Error('scope_denied'))).toMatch(/unticked/)
  })

  it('falls back to a generic message', () => {
    expect(calendarErrorMessage(new Error('weird'))).toMatch(/Couldn’t connect/)
  })
})

describe('deepLinkParams', () => {
  it('decodes the query of a deep link', () => {
    expect(deepLinkParams('hyperfocus://calendar?calendar_error=state_invalid&x=a%20b')).toEqual({
      calendar_error: 'state_invalid',
      x: 'a b',
    })
  })

  it('is empty without a query', () => {
    expect(deepLinkParams('hyperfocus://calendar')).toEqual({})
  })
})
