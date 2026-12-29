/**
 * TodayScreen.alarm.test.js — an alarm on Today (ADR-0050): a notice while
 * this phone would keep it from ringing properly, and turning it off from
 * its sheet. One scenario per file; see TodayScreen.test.js.
 */
import { afterAll, beforeAll, it, expect, jest } from '@jest/globals'
import { Platform } from 'react-native'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(() => Promise.resolve({})),
  deleteCommitment: jest.fn(),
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
import { listCommitments, updateCommitment } from '../api'
import TodayScreen from './TodayScreen'

const realOS = Platform.OS
beforeAll(() => {
  Platform.OS = 'android'
})
afterAll(() => {
  Platform.OS = realOS
})

it('says what is off, and turns the alarm off for good', async () => {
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
  await waitFor(() => screen.getByText('Allow notifications'))

  await act(async () => {
    fireEvent.press(screen.getByLabelText('Edit Tea'))
  })
  await act(async () => {
    fireEvent.press(screen.getByText('Turn off alarm'))
  })
  expect(updateCommitment).toHaveBeenCalledWith('a1', { status: 'abandoned' })
  expect(TaskNudges.stopTimer).toHaveBeenCalledWith('a1', 'dropped')
  await waitFor(() => expect(screen.queryByText('Allow notifications')).toBeNull())
})
