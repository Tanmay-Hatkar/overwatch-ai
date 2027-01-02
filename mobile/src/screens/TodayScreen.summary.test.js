/**
 * TodayScreen.summary.test.js — the line over today's timeline says how many
 * blocks are done and gives no minutes: planned lengths are not time spent,
 * and the real minutes are on Focus (ADR-0054). One scenario per file; see
 * TodayScreen.test.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render } from '@testing-library/react-native'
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
  return { useAuth: () => auth, useOptionalAuth: () => auth }
})
jest.mock('../lib/notifications', () => ({ syncCommitmentReminders: () => {} }))
jest.mock('../lib/ringAlarm', () => ({ reconcileRingAlarms: () => {} }))

import { listCommitments } from '../api'
import TodayScreen from './TodayScreen'

describe('TodayScreen — day summary', () => {
  it('counts what is done and shows no focused minutes', async () => {
    const due = new Date().toISOString()
    listCommitments.mockResolvedValue([
      { id: 'a', text: 'Write the report', status: 'done', due_at: due, duration_minutes: 15, focus: true },
      { id: 'b', text: 'Gym', status: 'open', due_at: due, duration_minutes: 60, focus: true },
    ])
    const screen = await render(
      <NavigationContainer>
        <TodayScreen navigation={{ navigate: jest.fn() }} />
      </NavigationContainer>,
    )

    expect(await screen.findByText('1 of 2 done')).toBeTruthy()
    expect(screen.queryByText(/focused/i)).toBeNull()
  })
})
