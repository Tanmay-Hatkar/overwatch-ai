/**
 * ChatScreen.closeUndo.test.js — Undo on a "Done" receipt reopens the
 * commitment chat ticked off, at the time it had (ADR-0043). One scenario
 * per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
  updateCommitment: jest.fn(() => Promise.resolve({})),
}))

import { sendChatMessage, updateCommitment } from '../api'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

describe('ChatScreen — close receipt Undo', () => {
  it('reopens the finished todo at its old time and marks the receipt undone', async () => {
    const dueAt = '2026-12-21T22:00:00+00:00'
    sendChatMessage.mockResolvedValueOnce({
      reply: "Nice — ticked off 'Finish the report'.",
      intent: 'close_commitment',
      close_action: 'done',
      closed: [{ id: 'c7', text: 'Finish the report', kind: 'todo', due_at: dueAt }],
    })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await sendViaInput(screen, 'I finished the report')
    await waitFor(() => screen.getByLabelText('Undo Done: Finish the report'))

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Undo Done: Finish the report'))
    })

    expect(updateCommitment).toHaveBeenCalledWith('c7', { status: 'open', due_at: dueAt })
    await waitFor(() => expect(screen.getByText('Undone')).toBeTruthy())
  })
})
