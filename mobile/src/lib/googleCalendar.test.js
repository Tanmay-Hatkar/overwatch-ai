import { describe, it, expect, jest, beforeEach } from '@jest/globals'

jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }))

import * as WebBrowser from 'expo-web-browser'
import { CALENDAR_REDIRECT, calendarErrorMessage, connectGoogleCalendar, deepLinkParams } from './googleCalendar'

const start = jest.fn(() => Promise.resolve({ auth_url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' }))

beforeEach(() => {
  start.mockClear()
  WebBrowser.openAuthSessionAsync.mockReset()
})

describe('connectGoogleCalendar', () => {
  it('opens the consent URL and listens for the overwatch://calendar deep link', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: 'overwatch://calendar?calendar=connected' })
    await expect(connectGoogleCalendar(start)).resolves.toBeUndefined()
    expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledWith(
      'https://accounts.google.com/o/oauth2/v2/auth?x=1',
      CALENDAR_REDIRECT,
    )
  })

  it('throws the backend error code', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: 'overwatch://calendar?calendar_error=scope_denied' })
    await expect(connectGoogleCalendar(start)).rejects.toThrow('scope_denied')
  })

  it('throws calendar_cancelled when the browser is closed', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'cancel' })
    await expect(connectGoogleCalendar(start)).rejects.toThrow('calendar_cancelled')
  })

  it('throws calendar_failed on an unexpected redirect', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: 'overwatch://calendar' })
    await expect(connectGoogleCalendar(start)).rejects.toThrow('calendar_failed')
  })

  it('does not open the browser when the backend refuses to start', async () => {
    const failing = jest.fn(() => Promise.reject(new Error('HTTP 503: Service Unavailable')))
    await expect(connectGoogleCalendar(failing)).rejects.toThrow('HTTP 503')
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
    expect(deepLinkParams('overwatch://calendar?calendar_error=state_invalid&x=a%20b')).toEqual({
      calendar_error: 'state_invalid',
      x: 'a b',
    })
  })

  it('is empty without a query', () => {
    expect(deepLinkParams('overwatch://calendar')).toEqual({})
  })
})
