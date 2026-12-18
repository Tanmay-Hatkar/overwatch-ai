/**
 * ChatScreen.planUndo.test.js — saying "lock it in" saves the pending plan
 * (ADR-0039), and the receipt's Undo takes the whole plan back: new blocks
 * deleted, existing todos put back to no time. One scenario per file; see
 * chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  lockDayPlan: jest.fn(),
  deleteCommitment: jest.fn(() => Promise.resolve()),
  updateCommitment: jest.fn(() => Promise.resolve({})),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { deleteCommitment, sendChatMessage, updateCommitment } from '../api'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

const PLAN = [
  { text: 'Write', start: '2030-01-02T09:00:00Z', duration_minutes: 60, kind: 'task' },
  { text: 'Renew passport', start: '2030-01-02T11:00:00Z', duration_minutes: 30, kind: 'task', commitment_id: 'c9' },
]

describe('ChatScreen — undoing a locked-in plan', () => {
  it('locks in by chat, then Undo deletes new blocks and unschedules existing todos', async () => {
    sendChatMessage
      .mockResolvedValueOnce({ reply: 'Two blocks. Lock it in?', intent: 'plan_day', plan: PLAN })
      .mockResolvedValueOnce({
        reply: 'Locked in. 2 blocks on your schedule.',
        intent: 'confirm_plan',
        locked_in: {
          reply: 'Locked in. 2 blocks on your schedule.',
          created: [{ id: 'c1', text: 'Write', due_at: PLAN[0].start, duration_minutes: 60 }],
          scheduled: [{ id: 'c9', text: 'Renew passport', due_at: PLAN[1].start, duration_minutes: 30 }],
          skipped: 0,
        },
      })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await sendViaInput(screen, 'plan my day')
    await waitFor(() => screen.getByText('Two blocks. Lock it in?'))
    await sendViaInput(screen, 'looks good, lock it in')
    await waitFor(() => screen.getByText('Locked in: 2 blocks'))

    expect(sendChatMessage.mock.calls[1][3]).toEqual(PLAN)
    expect(screen.getByText('On your schedule')).toBeTruthy()
    expect(screen.queryByLabelText('Lock it in')).toBeNull()

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Undo Locked in: 2 blocks'))
    })

    expect(deleteCommitment).toHaveBeenCalledWith('c1')
    expect(updateCommitment).toHaveBeenCalledWith('c9', { due_at: null })
    await waitFor(() => expect(screen.getByText('Undone')).toBeTruthy())
  })
})
