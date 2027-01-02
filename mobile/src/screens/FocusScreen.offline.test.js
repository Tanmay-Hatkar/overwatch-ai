/**
 * FocusScreen.offline.test.js — a start that can't be saved says so and keeps
 * the words; one whose timer fails doesn't save a second task (ADR-0054).
 */
import { it, expect, jest } from '@jest/globals'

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

import TaskNudges from '../../modules/task-nudges'
import { createCommitment } from '../api'
import FocusScreen from './FocusScreen'
import { BOX, phoneWith, press, renderFocus, type } from './focusScreenTestUtils'

it('keeps what was typed, and never makes a second task', async () => {
  phoneWith(null)
  createCommitment.mockRejectedValueOnce(new TypeError('Network request failed'))
  const { screen } = await renderFocus(FocusScreen)
  await type(screen, 'Write')
  await press(screen, 'Start')
  expect(screen.getByText(/you’re offline/)).toBeTruthy()
  expect(screen.getByLabelText(BOX).props.value).toBe('Write')
  expect(TaskNudges.startSession).not.toHaveBeenCalled()

  createCommitment.mockRejectedValueOnce(Object.assign(new Error('HTTP 500'), { status: 500 }))
  await press(screen, 'Start')
  expect(screen.queryByText(/you’re offline/)).toBeNull()
  expect(screen.getByText(/couldn’t be saved/)).toBeTruthy()

  createCommitment.mockResolvedValue({ id: 'c1', text: 'Write' })
  TaskNudges.startSession.mockRejectedValueOnce(new Error('native'))
  await press(screen, 'Start')
  expect(screen.getByText(/the timer didn’t start/)).toBeTruthy()
  await press(screen, 'Start')
  expect(createCommitment).toHaveBeenCalledTimes(3) // the two that failed, and one task
  expect(screen.getByText('Stop')).toBeTruthy()
})
