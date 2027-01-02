/**
 * TodayScreen.guardSync.test.js — finishing, reopening or deleting a focus
 * block on Today updates the distraction guard's plan and its status card
 * (ADR-0034). The API is a small in-memory server that, like the backend,
 * guards open focus blocks only.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'
import { Platform } from 'react-native'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../../modules/focus-guard', () => ({
  __esModule: true,
  default: {
    setPlan: jest.fn(() => Promise.resolve()),
    getServiceStatus: jest.fn(() => Promise.resolve({ enabled: true, running: true, popupBlockedAt: 0 })),
  },
}))
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn((key) => Promise.resolve(key === 'ow.focusGuard.consent' ? '1' : null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}))
jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(),
  deleteCommitment: jest.fn(),
  getFocusToday: jest.fn(),
  listFocusTargets: jest.fn(),
  getTodayCalendarEvents: jest.fn(() => Promise.resolve([])),
}))
jest.mock('../contexts/AuthContext', () => {
  const auth = { user: { name: 'Ada Lovelace', email: 'ada@example.com' }, logout: () => {} }
  return { useAuth: () => auth, useOptionalAuth: () => auth }
})
jest.mock('../lib/notifications', () => ({ syncCommitmentReminders: () => {} }))
// The nudge re-plan fetches the full list too; its own tests are in TodayScreen.nudgeResync.
jest.mock('../lib/taskNudges', () => ({
  onTaskNudgesChanged: () => () => {},
  refreshTaskNudges: () => Promise.resolve([]),
  stopTaskTimer: () => Promise.resolve(),
  reopenTask: jest.fn(() => Promise.resolve()),
}))
jest.mock('../lib/ringAlarm', () => ({ reconcileRingAlarms: () => {} }))
jest.mock('../onboarding/onboardingStore', () => ({
  hasSeenOnboarding: () => Promise.resolve(true),
  markOnboardingSeen: () => Promise.resolve(),
}))

import * as api from '../api'
import FocusGuard from '../../modules/focus-guard'
import { reopenTask } from '../lib/taskNudges'
import { __resetForTests as resetFocusGuard } from '../lib/focusGuard'
import TodayScreen from './TodayScreen'

const TARGETS = [{ id: 't1', kind: 'android_package', value: 'com.instagram.android' }]
const ACTIVE = /The popup is active until/
const NONE_LEFT = /once you start something on Focus/
const originalOS = Platform.OS
let server

function localDay(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function focusToday() {
  const blocks = server
    .filter((c) => c.status === 'open' && c.focus)
    .map((c) => ({
      id: c.id,
      text: c.text,
      start: c.due_at,
      end: new Date(Date.parse(c.due_at) + c.duration_minutes * 60_000).toISOString(),
    }))
  return { day: localDay(new Date()), blocks, targets: TARGETS }
}

function renderToday(status) {
  const due = new Date(Date.now() - 10 * 60_000).toISOString()
  server = [{ id: 'blk', text: 'Interview prep', status, due_at: due, duration_minutes: 60, focus: true }]
  return render(
    <NavigationContainer>
      <TodayScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  resetFocusGuard()
  Platform.OS = 'android'
  api.listCommitments.mockImplementation(async () => server.map((c) => ({ ...c })))
  api.updateCommitment.mockImplementation(async (id, fields) => {
    server = server.map((c) => (c.id === id ? { ...c, ...fields } : c))
    return {}
  })
  api.deleteCommitment.mockImplementation(async (id) => {
    server = server.filter((c) => c.id !== id)
  })
  api.getFocusToday.mockImplementation(async () => focusToday())
  api.listFocusTargets.mockResolvedValue(TARGETS)
})

afterEach(() => {
  Platform.OS = originalOS
})

describe('TodayScreen — guard plan', () => {
  it('finishing the running block says no focus block is left', async () => {
    const screen = await renderToday('open')
    await screen.findByText(ACTIVE)
    await fireEvent.press(screen.getAllByLabelText('Mark Interview prep done')[0])
    expect(await screen.findByText(NONE_LEFT)).toBeTruthy()
    expect(api.getFocusToday).toHaveBeenCalledTimes(2)
  })

  it('reopening a block says the popup is active again', async () => {
    const screen = await renderToday('done')
    await screen.findByText(NONE_LEFT)
    await fireEvent.press(screen.getAllByLabelText('Mark Interview prep not done')[0])
    expect(await screen.findByText(ACTIVE)).toBeTruthy()
  })

  it('a reopened block is no longer closed on the phone by the time the guard gets its plan', async () => {
    const screen = await renderToday('done')
    await screen.findByText(NONE_LEFT)
    FocusGuard.setPlan.mockClear()
    await fireEvent.press(screen.getAllByLabelText('Mark Interview prep not done')[0])
    await waitFor(() => expect(FocusGuard.setPlan).toHaveBeenCalled())
    expect(reopenTask).toHaveBeenCalledWith('blk')
    expect(reopenTask.mock.invocationCallOrder[0]).toBeLessThan(FocusGuard.setPlan.mock.invocationCallOrder[0])
  })

  it('deleting the running block says no focus block is left', async () => {
    const screen = await renderToday('open')
    await screen.findByText(ACTIVE)
    await fireEvent.press(screen.getAllByLabelText('Edit Interview prep')[0])
    await fireEvent.press(await screen.findByLabelText('Delete Interview prep'))
    await fireEvent.press(await screen.findByText('Delete'))
    expect(await screen.findByText(NONE_LEFT)).toBeTruthy()
  })

  it('a failed sync keeps the finished block finished', async () => {
    const screen = await renderToday('open')
    await screen.findByText(ACTIVE)
    api.getFocusToday.mockRejectedValue(new TypeError('Network request failed'))
    await fireEvent.press(screen.getAllByLabelText('Mark Interview prep done')[0])
    expect(await screen.findByText('The popup shows while you focus: after Start, and during planned focus blocks.')).toBeTruthy()
    await waitFor(() => expect(screen.getAllByLabelText('Mark Interview prep not done').length).toBeGreaterThan(0))
    // Today's own list is loaded once; the guard sync asks for open commitments only.
    expect(api.listCommitments.mock.calls.filter(([status]) => !status)).toHaveLength(1)
  })
})
