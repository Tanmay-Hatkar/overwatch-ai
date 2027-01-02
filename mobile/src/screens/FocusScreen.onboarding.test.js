/**
 * FocusScreen.onboarding.test.js — a new device sees the walkthrough on the
 * Focus tab once, How it works replays it (ADR-0032), and a popup that isn't
 * set up is one quiet line that never blocks Start (ADR-0054).
 */
import { afterAll, beforeAll, it, expect, jest } from '@jest/globals'
import { Platform } from 'react-native'
import { act, fireEvent, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  listCommitments: jest.fn(() => Promise.resolve([])),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(() => Promise.resolve({})),
  getTodayCalendarEvents: jest.fn(() => Promise.resolve([])),
  listFocusTargets: jest.fn(() => Promise.resolve([])),
}))
jest.mock('../contexts/AuthContext', () => {
  const auth = { user: { name: 'Ada Lovelace', email: 'ada@example.com' }, logout: () => {}, preview: false }
  return { useAuth: () => auth, useOptionalAuth: () => auth }
})
jest.mock('../lib/phoneSync', () => ({ syncPhone: jest.fn() }))
jest.mock('../onboarding/onboardingStore', () => ({
  hasSeenOnboarding: jest.fn(() => Promise.resolve(true)),
  markOnboardingSeen: jest.fn(() => Promise.resolve()),
}))

jest.mock('../lib/focusGuard', () => ({
  androidTargets: (targets) => targets,
  guardServiceStatus: jest.fn(() => Promise.resolve({ enabled: false, running: false, popupBlockedAt: 0 })),
  hasConsent: jest.fn(() => Promise.resolve(false)),
  isFocusGuardSupported: () => true,
  syncFocusPlan: jest.fn(),
}))

import { guardServiceStatus, hasConsent } from '../lib/focusGuard'
import { listFocusTargets } from '../api'
import { hasSeenOnboarding, markOnboardingSeen } from '../onboarding/onboardingStore'
import FocusScreen from './FocusScreen'
import { phoneWith, press, renderFocus, type } from './focusScreenTestUtils'

const realOS = Platform.OS
beforeAll(() => {
  Platform.OS = 'android'
})
afterAll(() => {
  Platform.OS = realOS
})

const LINE = /popup isn’t on/

it('shows the walkthrough once, and points at the popup setup without blocking', async () => {
  phoneWith(null)
  hasSeenOnboarding.mockResolvedValue(false)
  const { screen, navigation } = await renderFocus(FocusScreen)
  await waitFor(() => screen.getByText('Say the one thing'))
  await press(screen, 'Skip')
  expect(markOnboardingSeen).toHaveBeenCalledTimes(1)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('How it works'))
  })
  expect(screen.getByText('Say the one thing')).toBeTruthy()
  await press(screen, 'Skip')

  await waitFor(() => screen.getByText(LINE))
  await type(screen, 'Write')
  expect(screen.getByLabelText('Start').props.accessibilityState.disabled).toBe(false)
  await act(async () => {
    fireEvent.press(screen.getByText(LINE))
  })
  expect(navigation.navigate).toHaveBeenCalledWith('FocusDisclosure', { returnTo: 'Today' })
  expect([hasConsent, guardServiceStatus, listFocusTargets].every((fn) => fn.mock.calls.length > 0)).toBe(true)
})
