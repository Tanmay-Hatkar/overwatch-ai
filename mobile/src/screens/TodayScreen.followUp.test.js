/**
 * TodayScreen.followUp.test.js — ticking a follow-up off on Today (ADR-0047)
 * brings up its question; unticking puts its day and count back and takes the
 * question away. One scenario per file; see TodayScreen.test.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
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
jest.mock('../onboarding/onboardingStore', () => ({
  hasSeenOnboarding: () => Promise.resolve(true),
  markOnboardingSeen: () => Promise.resolve(),
}))

import { listCommitments, updateCommitment } from '../api'
import { localDay } from '../lib/dayTasks'
import TodayScreen from './TodayScreen'

describe('TodayScreen — finishing a follow-up', () => {
  it('asks its question, and unticking undoes the finish', async () => {
    const followUp = {
      id: 'f1',
      text: 'Follow up with Acme',
      kind: 'follow_up',
      status: 'open',
      due_at: null,
      due_on: localDay(new Date()),
      recurrence: 'every_n_days',
      repeat_every_days: 4,
      times_done: 2,
    }
    listCommitments.mockResolvedValue([followUp])
    updateCommitment.mockResolvedValueOnce({
      ...followUp,
      times_done: 3,
      follow_up_questions: [
        { kind: 'no_reply', text: 'Keep going, or let it go?', answers: [{ label: 'Keep going', changes: null }] },
      ],
    })
    const screen = await render(
      <NavigationContainer>
        <TodayScreen navigation={{ navigate: jest.fn() }} />
      </NavigationContainer>,
    )
    await waitFor(() => screen.getByText('Anytime today'))
    expect(screen.getByText('every 4 days')).toBeTruthy()

    await act(async () => fireEvent.press(screen.getByLabelText('Mark Follow up with Acme done')))
    expect(updateCommitment).toHaveBeenLastCalledWith('f1', { status: 'done' })
    await waitFor(() => screen.getByText('Keep going, or let it go?'))

    updateCommitment.mockResolvedValueOnce(followUp)
    await act(async () => fireEvent.press(screen.getByLabelText('Mark Follow up with Acme not done')))
    expect(updateCommitment).toHaveBeenLastCalledWith('f1', {
      status: 'open',
      due_on: followUp.due_on,
      times_done: 2,
    })
    expect(screen.queryByText('Keep going, or let it go?')).toBeNull()
  })

  it.each([
    ['weekly', (due) => ({ status: 'open', due_at: due, times_done: 1, last_done_on: null })],
    ['none', () => ({ status: 'open' })],
  ])('unticking a timed one that repeats %s sends what finishing changed', async (recurrence, expected) => {
    const due = new Date()
    due.setHours(23, 0, 0, 0)
    const timed = {
      id: 't1',
      text: 'Follow up with Globex',
      kind: 'follow_up',
      status: 'open',
      due_at: due.toISOString(),
      due_on: null,
      recurrence,
      repeat_every_days: null,
      times_done: 1,
      last_done_on: null,
    }
    listCommitments.mockResolvedValue([timed])
    updateCommitment.mockResolvedValue(timed)
    const screen = await render(
      <NavigationContainer>
        <TodayScreen navigation={{ navigate: jest.fn() }} />
      </NavigationContainer>,
    )
    await waitFor(() => screen.getAllByLabelText('Mark Follow up with Globex done'))
    await act(async () => fireEvent.press(screen.getAllByLabelText('Mark Follow up with Globex done')[0]))
    await act(async () => fireEvent.press(screen.getAllByLabelText('Mark Follow up with Globex not done')[0]))
    expect(updateCommitment).toHaveBeenLastCalledWith('t1', expected(timed.due_at))
  })
})
