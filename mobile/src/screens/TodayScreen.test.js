/**
 * TodayScreen.test.js — the Today screen end to end against a mocked API:
 * Now/Next card, the timeline with its guarded block, untimed todos, and
 * carried-over items. One scenario per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest, beforeAll, afterAll } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

// 2pm local; only Date is faked so the screen's timers and promises run normally.
const NOW = new Date(2026, 9, 9, 14, 0)
const at = (h, m = 0, dayOffset = 0) => new Date(2026, 9, 9 + dayOffset, h, m).toISOString()

jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(),
  deleteCommitment: jest.fn(),
  getTodayCalendarEvents: jest.fn(() => Promise.resolve([])),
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
import TodayScreen from './TodayScreen'

const commitments = [
  { id: 'a', text: 'Deep work: thesis', status: 'open', due_at: at(13, 30), duration_minutes: 90, focus: true },
  { id: 'b', text: 'Gym', status: 'open', due_at: at(18), duration_minutes: 60, focus: false },
  { id: 'c', text: 'Buy stamps', status: 'open', due_at: null, group_name: 'Errands' },
  { id: 'd', text: 'Email landlord', status: 'open', due_at: at(10, 0, -1) },
]

beforeAll(() => {
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      'nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval',
      'clearInterval', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
      'requestIdleCallback', 'cancelIdleCallback', 'hrtime', 'performance',
    ],
  })
})
afterAll(() => jest.useRealTimers())

describe('TodayScreen', () => {
  it('shows the running block, the timeline, untimed todos and carried-over items', async () => {
    listCommitments.mockResolvedValue(commitments)
    const navigation = { navigate: jest.fn() }
    const screen = await render(
      <NavigationContainer>
        <TodayScreen navigation={navigation} />
      </NavigationContainer>,
    )

    await waitFor(() => expect(screen.getByText('NOW')).toBeTruthy())
    expect(screen.getByText(/^1 hr left · ends/)).toBeTruthy()
    expect(screen.getByText(/^Then: Gym at/)).toBeTruthy()

    expect(screen.getByText("Today's plan")).toBeTruthy()
    expect(screen.getByText('Anytime today')).toBeTruthy()
    expect(screen.getByText('From earlier')).toBeTruthy()
    expect(screen.queryByText(/overdue/i)).toBeNull()
    expect(screen.getAllByLabelText('Guarded block').length).toBeGreaterThan(0)

    // Weekly goals and section tags are off this screen (ADR-0028); goals
    // are a tab (ADR-0033), and at 2pm the shortcut offers the morning brief.
    expect(screen.queryByText('This week')).toBeNull()
    expect(screen.queryByText('Errands')).toBeNull()
    fireEvent.press(screen.getByLabelText('Morning brief'))
    expect(navigation.navigate).toHaveBeenCalledWith('Reflect', { mode: 'morning' })
  })
})
