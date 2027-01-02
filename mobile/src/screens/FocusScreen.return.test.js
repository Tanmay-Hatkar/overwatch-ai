/**
 * FocusScreen.return.test.js — opening the app again shows what the phone
 * kept: time up asks, a forgotten timer says it was stopped, and a waiting
 * question brings the user to this tab (ADR-0054).
 */
import { afterAll, beforeAll, it, expect, jest } from '@jest/globals'
import { AppState, Platform } from 'react-native'
import { act, waitFor } from '@testing-library/react-native'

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

import FocusScreen from './FocusScreen'
import TaskNudges from '../../modules/task-nudges'
import { phoneWith, press, renderFocus, runningSession } from './focusScreenTestUtils'

const realOS = Platform.OS
beforeAll(() => {
  Platform.OS = 'android'
})
afterAll(() => {
  Platform.OS = realOS
})

it('shows the kept session, and asks when its time is up', async () => {
  const onState = []
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, fn) => {
    onState.push(fn)
    return { remove: () => {} }
  })
  const comeBack = () => act(async () => onState.forEach((fn) => fn('active')))

  const phone = phoneWith(runningSession({ text: 'Write', minutes: 25, run: 10 }))
  const { screen, navigation } = await renderFocus(FocusScreen)
  await waitFor(() => screen.getByText('Write'))
  expect(screen.getByLabelText(/^(15:00|14:5\d) left$/)).toBeTruthy()
  await comeBack()
  expect(navigation.navigate).not.toHaveBeenCalled()

  phone.session = runningSession({ text: 'Write', minutes: 25, run: 27 })
  await comeBack()
  expect(navigation.navigate).toHaveBeenCalledWith('Focus')
  expect(screen.getByText('Time’s up.')).toBeTruthy()
  await press(screen, '+15 min')
  expect(screen.getByText('Stop')).toBeTruthy()

  phone.session = { phase: 'asking', commitmentId: 'c1', text: 'Write', forgotten: true, done: null, line: '' }
  await comeBack()
  expect(screen.getByText('The timer was left running, so it was stopped.')).toBeTruthy()
  await press(screen, 'Not yet')
  expect(TaskNudges.answerSession).toHaveBeenCalledWith('c1', false)
  expect(screen.getByText('Still open')).toBeTruthy()
})
