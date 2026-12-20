/**
 * TodayScreen.calendar.test.js — today's Google Calendar events sit on the
 * timeline next to blocks, read-only and distinct from them (ADR-0031); a
 * failed calendar fetch never gets in the way of the plan.
 */
import { describe, it, expect, jest, beforeAll, afterAll } from '@jest/globals'
import { render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

const NOW = new Date(2026, 9, 9, 14, 0)
const at = (h, m = 0) => new Date(2026, 9, 9, h, m).toISOString()

jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(),
  deleteCommitment: jest.fn(),
  getTodayCalendarEvents: jest.fn(),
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

import { getTodayCalendarEvents, listCommitments } from '../api'
import TodayScreen from './TodayScreen'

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

function renderToday() {
  return render(
    <NavigationContainer>
      <TodayScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>,
  )
}

describe('TodayScreen calendar events', () => {
  it('shows timed and all-day events on the timeline, distinct from blocks', async () => {
    listCommitments.mockResolvedValue([
      { id: 'gym', text: 'Gym', status: 'open', due_at: at(18), duration_minutes: 60, focus: false },
    ])
    getTodayCalendarEvents.mockResolvedValue([
      { id: 'e1', title: 'Dentist', start_at: at(16), end_at: at(16, 30), all_day: false, location: 'Main St' },
      { id: 'e2', title: 'Diwali', start_at: at(0), end_at: at(23, 59), all_day: true },
    ])
    const screen = await renderToday()

    await waitFor(() => expect(screen.getByText('Dentist')).toBeTruthy())
    expect(screen.getByLabelText(/^Calendar event: Dentist/)).toBeTruthy()
    expect(screen.getByLabelText('All-day calendar event: Diwali')).toBeTruthy()
    expect(screen.getByText('All day')).toBeTruthy()
    expect(screen.getByText('Main St')).toBeTruthy()
    // Gym shows twice: on the timeline and on the Now/Next card, which stays
    // about the user's own plan even with a meeting coming up first.
    expect(screen.getAllByText('Gym').length).toBe(2)
    expect(screen.getByText('UP NEXT')).toBeTruthy()
  })

  it('still shows the plan when the calendar fetch fails', async () => {
    listCommitments.mockResolvedValue([
      { id: 'gym', text: 'Gym', status: 'open', due_at: at(18), duration_minutes: 60, focus: false },
    ])
    getTodayCalendarEvents.mockRejectedValue(new Error('HTTP 500'))
    const screen = await renderToday()

    await waitFor(() => expect(screen.getAllByText('Gym').length).toBeGreaterThan(0))
    expect(screen.queryByLabelText(/Calendar event/)).toBeNull()
  })
})
