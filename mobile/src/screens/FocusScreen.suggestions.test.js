/**
 * FocusScreen.suggestions.test.js — a suggestion fills the box; the user's
 * own task is started as it is, and changed words make a new one (ADR-0054).
 */
import { it, expect, jest } from '@jest/globals'
import { waitFor } from '@testing-library/react-native'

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
import { createCommitment, listCommitments } from '../api'
import FocusScreen from './FocusScreen'
import { BOX, phoneWith, press, renderFocus, type } from './focusScreenTestUtils'

it('starts the task behind a suggestion instead of saving it again', async () => {
  const phone = phoneWith(null)
  const task = { id: 't1', text: 'Call mom', status: 'open', due_at: new Date().toISOString(), due_on: null }
  listCommitments.mockResolvedValue([task])
  const { screen } = await renderFocus(FocusScreen)
  await waitFor(() => screen.getByText('Call mom'))
  await press(screen, 'Call mom')
  expect(screen.getByLabelText(BOX).props.value).toBe('Call mom')
  await press(screen, 'Start')
  expect(createCommitment).not.toHaveBeenCalled()
  expect(TaskNudges.startSession).toHaveBeenCalledWith(JSON.stringify(task), 25)
  await waitFor(() => screen.getByText('Stop'))

  await press(screen, 'Stop')
  expect(TaskNudges.answerSession).toHaveBeenCalledWith('t1', false)
  expect(screen.queryByText('Did you do it?')).toBeNull()
  expect(screen.getByText('Still open')).toBeTruthy()
  await press(screen, 'Next thing')

  await waitFor(() => screen.getByText('Call mom'))
  await press(screen, 'Call mom')
  await type(screen, 'Call mom and dad')
  createCommitment.mockResolvedValue({ id: 'c2', text: 'Call mom and dad' })

  // A reminder's Start ran another task meanwhile: ask before stopping it.
  phone.session = { phase: 'paused', commitmentId: 'x', text: 'Laundry', elapsedMs: 0, remainingMs: null, startedAt: 0, at: 0 }
  await press(screen, 'Start')
  expect(screen.getByText('Stop “Laundry” first?')).toBeTruthy()
  expect(createCommitment).not.toHaveBeenCalled()
  await press(screen, 'Switch')
  expect(createCommitment).toHaveBeenCalledTimes(1)
  await waitFor(() => screen.getByText('Call mom and dad'))
})
