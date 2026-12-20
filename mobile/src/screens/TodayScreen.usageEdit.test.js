/**
 * TodayScreen.usageEdit.test.js — an edit opened from the nudge's "Move it"
 * is logged in the private usage log (ADR-0036) by field name, never text.
 * One scenario per file (see TodayScreen.test.js); usageLog is the global jest.setup.js stub.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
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
import { requestMove, __resetForTests as resetFocusGuard } from '../lib/focusGuard'
import { track } from '../lib/usageLog'
import TodayScreen from './TodayScreen'

function renderToday() {
  return render(
    <NavigationContainer>
      <TodayScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>,
  )
}

function calls(type) {
  return track.mock.calls.filter(([t]) => t === type).map(([, props]) => props)
}

beforeEach(() => {
  jest.clearAllMocks()
  resetFocusGuard()
})

describe('TodayScreen — usage log', () => {
  it('logs an edit opened from the nudge by field names, never the text', async () => {
    const due = new Date(Date.now() + 60 * 60_000).toISOString()
    listCommitments.mockResolvedValue([
      { id: 'blk', text: 'Interview prep', status: 'open', due_at: due, duration_minutes: 60, focus: true },
    ])
    requestMove('blk')
    const screen = await renderToday()
    await screen.findByDisplayValue('Interview prep')
    await fireEvent.press(screen.getByLabelText('Duration 30 min'))
    await fireEvent.press(screen.getByText('Save'))

    await waitFor(() =>
      expect(calls('plan_changed')).toEqual([{ commitment_id: 'blk', source: 'nudge', fields: 'duration_minutes' }]),
    )
    expect(calls('block_edited')).toEqual([{ block_id: 'blk', fields: 'duration_minutes', source: 'nudge' }])
    expect(calls('block_moved')).toEqual([])
    expect(JSON.stringify(track.mock.calls)).not.toContain('Interview')
  })
})
