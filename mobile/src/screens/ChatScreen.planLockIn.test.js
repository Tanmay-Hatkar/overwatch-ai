/**
 * ChatScreen.planLockIn.test.js — "plan my day" shows a proposed plan with
 * one "Lock it in" button (ADR-0039); tapping it saves the plan and shows
 * the exchange with a receipt. Logged by counts only, never the plan's text.
 * One scenario per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  lockDayPlan: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { lockDayPlan, sendChatMessage } from '../api'
import { track } from '../lib/usageLog'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

const PLAN = [
  { text: 'Write the report', start: '2030-01-02T09:00:00Z', duration_minutes: 90, kind: 'task', focus: true },
  { text: 'Standup', start: '2030-01-02T10:30:00Z', duration_minutes: 30, kind: 'fixed' },
  { text: 'Break', start: '2030-01-02T11:00:00Z', duration_minutes: 15, kind: 'break' },
  { text: 'Gym', start: '2030-01-02T18:00:00Z', duration_minutes: 60, kind: 'task' },
]

describe('ChatScreen — day plan lock-in', () => {
  it('shows the plan, locks it in from the button, and logs counts only', async () => {
    sendChatMessage.mockResolvedValueOnce({
      reply: 'Report first, gym at 6. Lock it in, or tell me what to change.',
      intent: 'plan_day',
      plan: PLAN,
    })
    lockDayPlan.mockResolvedValueOnce({
      reply: 'Locked in. 2 blocks on your schedule, starting with Write the report at 9 AM.',
      created: [
        { id: 'c1', text: 'Write the report', due_at: PLAN[0].start, duration_minutes: 90, focus: true },
        { id: 'c2', text: 'Gym', due_at: PLAN[3].start, duration_minutes: 60, focus: false },
      ],
      scheduled: [],
      skipped: 0,
    })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await sendViaInput(screen, 'plan my day: report and gym')

    await waitFor(() => screen.getByText('Write the report'))
    expect(screen.getByText('Standup')).toBeTruthy()
    expect(screen.getAllByTestId('plan-row-task')).toHaveLength(2)
    expect(sendChatMessage.mock.calls[0][3]).toBeUndefined()

    await act(async () => {})
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Lock it in'))
    })

    expect(lockDayPlan).toHaveBeenCalledWith(PLAN)
    await waitFor(() => screen.getByText('Locked in: 2 blocks'))
    expect(screen.getByText('Lock it in')).toBeTruthy() // the user turn now
    expect(screen.getByText('On your schedule')).toBeTruthy()
    expect(screen.queryByLabelText('Lock it in')).toBeNull()

    const logged = Object.fromEntries(track.mock.calls.map(([type, props]) => [type, props]))
    expect(logged.day_plan_proposed).toEqual({ blocks: 4, tasks: 2, adjusted: false })
    expect(logged.day_plan_confirmed).toEqual({ created: 2, scheduled: 0, skipped: 0, source: 'button' })
    expect(track.mock.calls.filter(([type]) => type === 'plan_created')).toHaveLength(2)
    expect(JSON.stringify(track.mock.calls).toLowerCase()).not.toContain('report')
  })
})
