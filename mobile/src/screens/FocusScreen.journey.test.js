/**
 * FocusScreen.journey.test.js — type it, start it once, finish it, and read
 * the one line (ADR-0054). One render per file; see focusScreenTestUtils.js.
 */
import { it, expect, jest } from '@jest/globals'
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

import TaskNudges from '../../modules/task-nudges'
import { createCommitment } from '../api'
import FocusScreen from './FocusScreen'
import { phoneWith, press, renderFocus, type } from './focusScreenTestUtils'

it('goes from the question to the summary and back, saving one task for a double tap', async () => {
  phoneWith(null)
  let saved
  createCommitment.mockImplementation((body) => new Promise((resolve) => (saved = () => resolve({ id: 'c1', ...body }))))
  const { screen } = await renderFocus(FocusScreen)
  await waitFor(() => screen.getByText('What’s the one thing you’re doing now?'))

  const start = screen.getByLabelText('Start')
  expect(start.props.accessibilityState.disabled).toBe(true)
  await type(screen, '  Finish 3 job applications ')
  await press(screen, '45 min')
  await act(async () => {
    fireEvent.press(screen.getByLabelText('Start'))
    fireEvent.press(screen.getByLabelText('Start'))
  })
  await act(async () => saved())
  expect(createCommitment).toHaveBeenCalledTimes(1)
  expect(createCommitment.mock.calls[0][0]).toMatchObject({ text: 'Finish 3 job applications', duration_minutes: 45, focus: true })
  expect(TaskNudges.startSession).toHaveBeenCalledTimes(1)

  await waitFor(() => screen.getByText('Finish 3 job applications'))
  expect(screen.getByLabelText(/^(45:00|44:5\d) left$/)).toBeTruthy()
  await press(screen, '+15 min')
  expect(screen.getByLabelText(/^(1:00:00|59:5\d) left$/)).toBeTruthy()

  await press(screen, 'Done')
  expect(screen.getByText('Did you do it?')).toBeTruthy()
  expect(screen.queryByText('+15 min')).toBeNull() // the clock has stopped
  await press(screen, 'Yes')
  expect(TaskNudges.answerSession).toHaveBeenCalledWith('c1', true)
  expect(screen.getByText('45 minutes. Drifted twice, came back twice.')).toBeTruthy()

  await press(screen, 'Next thing')
  expect(screen.getByText('What’s the one thing you’re doing now?')).toBeTruthy()
})
