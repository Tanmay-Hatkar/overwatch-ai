/**
 * AuthContext.preview.test.js — entering and leaving the web preview
 * (ADR-0030) never calls the backend, and leaving it returns to the login
 * screen. Uses the real api.js so the "no network" claim is checked end to
 * end through apiFetch.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'
import { act, render, waitFor } from '@testing-library/react-native'
import { Platform, Text } from 'react-native'

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}))

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { apiBaseUrl: 'https://api.test' } } },
}))

jest.mock('../../modules/widget', () => ({
  __esModule: true,
  default: { configure: jest.fn(), clear: jest.fn(), refreshNow: jest.fn() },
}))

import { AuthProvider, useAuth } from './AuthContext'
import { stopPreview } from '../preview/previewMode'

let auth
function Probe() {
  auth = useAuth()
  return <Text>{auth.user ? auth.user.name : 'signed out'}</Text>
}

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'web')
  global.fetch = jest.fn(() =>
    Promise.resolve({ ok: false, status: 401, statusText: 'Unauthorized', json: () => Promise.resolve({}) }),
  )
})

afterEach(() => {
  stopPreview()
  jest.restoreAllMocks()
})

describe('AuthContext — web preview', () => {
  it('enters with the sample user and exits without touching the backend', async () => {
    const screen = await render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByText('signed out')).toBeTruthy())
    expect(auth.canPreview).toBe(true)
    expect(global.fetch).not.toHaveBeenCalled()

    await act(() => auth.enterPreview())
    expect(screen.getByText('Preview')).toBeTruthy()
    expect(auth.preview).toBe(true)

    await act(() => auth.logout())
    expect(screen.getByText('signed out')).toBeTruthy()
    expect(auth.preview).toBe(false)
    expect(global.fetch).not.toHaveBeenCalled()
  })
})

describe('AuthContext — native', () => {
  it('still checks the session with the backend on mount', async () => {
    jest.replaceProperty(Platform, 'OS', 'android')
    const screen = await render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByText('signed out')).toBeTruthy())
    expect(auth.canPreview).toBe(false)
    expect(global.fetch).toHaveBeenCalledWith('https://api.test/auth/me', expect.anything())
  })
})
