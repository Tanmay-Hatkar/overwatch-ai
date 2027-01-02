/**
 * TodayScreen.alarm.test.js — an alarm saved before alarms were put away
 * (ADR-0054) still shows on Today and can be deleted from its sheet, without
 * the notice about ringing. One scenario per file; see TodayScreen.test.js.
 */
import { afterAll, beforeAll, it, expect, jest } from '@jest/globals'
import { Platform } from 'react-native'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(),
  deleteCommitment: jest.fn(() => Promise.resolve(null)),
  getFocusToday: jest.fn(),
}))
jest.mock('../contexts/AuthContext', () => {
  const auth = { user: { name: 'Ada Lovelace', email: 'ada@example.com' }, logout: () => {} }
  return { useAuth: () => auth, useOptionalAuth: () => auth }
})
jest.mock('../lib/notifications', () => ({ syncCommitmentReminders: () => {} }))
jest.mock('../lib/ringAlarm', () => ({ reconcileRingAlarms: () => {} }))
jest.mock('../lib/focusGuard', () => ({
  clearMoveRequest: () => {},
  hasConsent: () => Promise.resolve(false),
  isFocusGuardSupported: () => false,
  subscribeMoveRequests: () => () => {},
  syncFocusPlan: () => {},
}))
jest.mock('../components/GuardStatusCard', () => () => null)
jest.mock('../onboarding/onboardingStore', () => ({
  hasSeenOnboarding: () => Promise.resolve(true),
  markOnboardingSeen: () => Promise.resolve(),
}))

import RingAlarm from '../../modules/ring-alarm'
import TaskNudges from '../../modules/task-nudges'
import { deleteCommitment, listCommitments } from '../api'
import TodayScreen from './TodayScreen'

const realOS = Platform.OS
beforeAll(() => {
  Platform.OS = 'android'
})
afterAll(() => {
  Platform.OS = realOS
})

it('shows the alarm without a notice, and deletes it for good', async () => {
  RingAlarm.alarmReadiness.mockResolvedValue({ notifications: false, exact: true, fullScreen: true })
  const due = new Date()
  due.setHours(due.getHours() + 1)
  const alarm = { id: 'a1', text: 'Tea', kind: 'alarm', status: 'open', recurrence: 'daily', due_at: due.toISOString() }
  listCommitments.mockResolvedValueOnce([alarm]).mockResolvedValue([])
  const screen = await render(
    <NavigationContainer>
      <TodayScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>,
  )
  await waitFor(() => screen.getByLabelText('Edit Tea'))
  expect(screen.queryByText('Allow notifications')).toBeNull()

  await act(async () => {
    fireEvent.press(screen.getByLabelText('Edit Tea'))
  })
  await act(async () => {
    fireEvent.press(screen.getByText('Delete alarm'))
  })
  await act(async () => {
    fireEvent.press(screen.getByText('Delete'))
  })
  expect(deleteCommitment).toHaveBeenCalledWith('a1')
  expect(TaskNudges.stopTimer).toHaveBeenCalledWith('a1', 'deleted')
  await waitFor(() => expect(screen.queryByLabelText('Edit Tea')).toBeNull())
})
