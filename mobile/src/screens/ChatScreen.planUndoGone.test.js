/**
 * ChatScreen.planUndoGone.test.js — Undo of a locked-in plan (ADR-0040)
 * still finishes when one of its blocks is already gone: a 404 on that
 * delete counts as undone, and the rest of the plan is still taken back.
 * One scenario per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  lockDayPlan: jest.fn(),
  deleteCommitment: jest.fn(),
  updateCommitment: jest.fn(() => Promise.resolve({})),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { deleteCommitment, sendChatMessage, updateCommitment } from '../api'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

const PLAN = [
  { text: 'Write', start: '2030-01-02T09:00:00Z', duration_minutes: 60, kind: 'task' },
  { text: 'Gym', start: '2030-01-02T18:00:00Z', duration_minutes: 60, kind: 'task' },
  { text: 'Renew passport', start: '2030-01-02T11:00:00Z', duration_minutes: 30, kind: 'task', commitment_id: 'c9' },
]

describe('ChatScreen — undoing a plan with a block already deleted', () => {
  it('treats a 404 on one delete as undone and finishes the rest', async () => {
    const gone = Object.assign(new Error('HTTP 404: Not Found'), { status: 404 })
    deleteCommitment.mockRejectedValueOnce(gone).mockResolvedValue(null)
    sendChatMessage
      .mockResolvedValueOnce({ reply: 'Three blocks. Lock it in?', intent: 'plan_day', plan: PLAN })
      .mockResolvedValueOnce({
        reply: 'Locked in. 3 blocks on your schedule.',
        intent: 'confirm_plan',
        locked_in: {
          reply: 'Locked in. 3 blocks on your schedule.',
          created: [
            { id: 'c1', text: 'Write', due_at: PLAN[0].start, duration_minutes: 60 },
            { id: 'c2', text: 'Gym', due_at: PLAN[1].start, duration_minutes: 60 },
          ],
          scheduled: [{ id: 'c9', text: 'Renew passport', due_at: PLAN[2].start, duration_minutes: 30 }],
          skipped: 0,
        },
      })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await sendViaInput(screen, 'plan my day')
    await waitFor(() => screen.getByText('Three blocks. Lock it in?'))
    await sendViaInput(screen, 'lock it in')
    await waitFor(() => screen.getByText('Locked in: 3 blocks'))

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Undo Locked in: 3 blocks'))
    })

    expect(deleteCommitment.mock.calls.map((call) => call[0])).toEqual(['c1', 'c2'])
    expect(updateCommitment).toHaveBeenCalledWith('c9', { due_at: null })
    await waitFor(() => expect(screen.getByText('Undone')).toBeTruthy())
  })
})
