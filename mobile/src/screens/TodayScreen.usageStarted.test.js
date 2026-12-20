/**
 * TodayScreen.usageStarted.test.js — Today logs a running block as started,
 * once per occurrence, in the private usage log (ADR-0036). One scenario per file
 * (see TodayScreen.test.js); usageLog is the global jest.setup.js stub.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(() => Promise.resolve({})),
  deleteCommitment: jest.fn(),
  getFocusToday: jest.fn(),
  getTodayCalendarEvents: jest.fn(() => Promise.resolve([])),
}))
jest.mock('../contexts/AuthContext', () => {
  const auth = { user: { name: 'Ada Lovelace', email: 'ada@example.com' }, logout: () => {} }
  return { useAuth: () => auth, useOptionalAuth: () => auth }
})
jest.mock('../lib/notifications', () => ({ syncCommitmentReminders: () => {} }))
jest.mock('../lib/ringAlarm', () => ({ reconcileRingAlarms: () => {} }))
jest.mock('../onboarding/onboardingStore', () => ({
  hasSeenOnboarding: () => Promise.resolve(true),
  markOnboardingSeen: () => Promise.resolve(),
}))

import { listCommitments } from '../api'
import { __resetForTests as resetFocusGuard } from '../lib/focusGuard'
import { trackOnce } from '../lib/usageLog'
import TodayScreen from './TodayScreen'

function renderToday() {
  return render(
    <NavigationContainer>
      <TodayScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  resetFocusGuard()
})

describe('TodayScreen — usage log', () => {
  it('logs a running block as started, once per occurrence', async () => {
    const start = new Date(Date.now() - 10 * 60_000).toISOString()
    listCommitments.mockResolvedValue([
      { id: 'blk', text: 'Deep work', status: 'open', due_at: start, duration_minutes: 60, focus: true },
    ])
    await renderToday()
    await waitFor(() =>
      expect(trackOnce).toHaveBeenCalledWith(
        `block_started:blk@${new Date(start).toISOString()}`,
        'block_started',
        { block_id: 'blk', duration_minutes: 60, focus: true },
        new Date(start),
      ),
    )
  })
})
