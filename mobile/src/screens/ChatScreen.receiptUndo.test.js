/**
 * ChatScreen.receiptUndo.test.js — Undo on a chat receipt deletes the todo
 * chat just added. One scenario per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
  deleteCommitment: jest.fn(() => Promise.resolve()),
  undoGoalLog: jest.fn(),
}))

import { deleteCommitment, sendChatMessage, undoGoalLog } from '../api'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

describe('ChatScreen — receipt Undo', () => {
  it('deletes the todo chat just added and marks the receipt undone', async () => {
    sendChatMessage.mockResolvedValueOnce({
      reply: 'Got it.',
      intent: 'add_commitment',
      commitment: { id: 'c7', text: 'Call mom' },
    })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Overwatch…'))
    await sendViaInput(screen, 'call mom after lunch')
    await waitFor(() => screen.getByLabelText('Undo Added: Call mom'))

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Undo Added: Call mom'))
    })

    expect(deleteCommitment).toHaveBeenCalledWith('c7')
    expect(undoGoalLog).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByText('Undone')).toBeTruthy())
    expect(screen.queryByLabelText('Undo Added: Call mom')).toBeNull()
  })
})
