/**
 * TodayScreen.move.test.js — "Move it" on the distraction nudge
 * (ADR-0034) lands on Today with that block's edit sheet open, so the
 * user can pick a new time. One scenario per file; see TodayScreen.test.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(),
  deleteCommitment: jest.fn(),
  getFocusToday: jest.fn(),
}))
jest.mock('../contexts/AuthContext', () => {
  const auth = { user: { name: 'Ada Lovelace', email: 'ada@example.com' }, logout: () => {} }
  // The header's account avatar reads the same state (ADR-0033).
  return { useAuth: () => auth, useOptionalAuth: () => auth }
})
jest.mock('../lib/notifications', () => ({ syncCommitmentReminders: () => {} }))
jest.mock('../lib/ringAlarm', () => ({ reconcileRingAlarms: () => {} }))
jest.mock('../onboarding/onboardingStore', () => ({
  hasSeenOnboarding: () => Promise.resolve(true),
  markOnboardingSeen: () => Promise.resolve(),
}))

import { listCommitments } from '../api'
import { requestMove } from '../lib/focusGuard'
import TodayScreen from './TodayScreen'

describe('TodayScreen — Move it from the nudge', () => {
  it('opens the edit sheet for the moved block', async () => {
    const due = new Date(Date.now() + 60 * 60_000).toISOString()
    listCommitments.mockResolvedValue([
      { id: 'blk', text: 'Interview prep', status: 'open', due_at: due, duration_minutes: 60, focus: true },
      { id: 'other', text: 'Gym', status: 'open', due_at: null },
    ])
    requestMove('blk')

    const navigation = { navigate: jest.fn() }
    const screen = await render(
      <NavigationContainer>
        <TodayScreen navigation={navigation} />
      </NavigationContainer>,
    )

    await waitFor(() => expect(screen.getByDisplayValue('Interview prep')).toBeTruthy())
    expect(navigation.navigate).toHaveBeenCalledWith('Today')
  })
})
