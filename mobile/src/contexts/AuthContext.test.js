/**
 * AuthContext.test.js — signing out stops the distraction guard (ADR-0030):
 * the cached focus plan is cleared so the signed-out account's blocks no
 * longer trigger nudges, even when the backend logout call fails.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { Pressable, Text } from 'react-native'
import { fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  getCurrentUser: jest.fn(() => Promise.resolve({ id: 'u1', name: 'Ada' })),
  logout: jest.fn(() => Promise.resolve()),
  startGoogleLogin: jest.fn(),
}))

jest.mock('../lib/focusGuard', () => ({
  clearFocusPlan: jest.fn(() => Promise.resolve()),
}))

import { logout as apiLogout } from '../api'
import { clearFocusPlan } from '../lib/focusGuard'
import { AuthProvider, useAuth } from './AuthContext'

function Probe() {
  const { user, logout } = useAuth()
  return (
    <Pressable accessibilityLabel="Sign out" onPress={logout}>
      <Text>{user ? `signed in as ${user.name}` : 'signed out'}</Text>
    </Pressable>
  )
}

async function signOut() {
  const screen = await render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  )
  expect(await screen.findByText('signed in as Ada')).toBeTruthy()
  expect(clearFocusPlan).not.toHaveBeenCalled()
  await fireEvent.press(screen.getByLabelText('Sign out'))
  await waitFor(() => expect(screen.getByText('signed out')).toBeTruthy())
}

describe('AuthContext logout', () => {
  beforeEach(() => jest.clearAllMocks())

  it('clears the cached focus plan', async () => {
    await signOut()
    expect(clearFocusPlan).toHaveBeenCalledTimes(1)
  })

  it('clears the cached focus plan when the backend logout fails', async () => {
    apiLogout.mockRejectedValueOnce(new TypeError('Network request failed'))
    await signOut()
    expect(clearFocusPlan).toHaveBeenCalledTimes(1)
  })
})
