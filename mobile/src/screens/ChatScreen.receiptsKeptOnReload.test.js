/**
 * ChatScreen.receiptsKeptOnReload.test.js — coming back to the Chat tab
 * reloads history from the server, whose turns carry no receipts; the
 * receipts (and Undo) from this session stay on their replies. One
 * scenario per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(),
  deleteCommitment: jest.fn(() => Promise.resolve()),
}))

import { getChatHistory, sendChatMessage } from '../api'
import ChatScreen from './ChatScreen'
import { sendViaInput } from './chatScreenTestUtils'

describe('ChatScreen — receipts after a tab return', () => {
  it('keeps the receipt and its Undo on the reply after the history reloads', async () => {
    getChatHistory.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { role: 'user', content: 'gym at 7 tomorrow' },
      { role: 'assistant', content: 'Got it.' },
      { role: 'assistant', content: 'Still on for the gym tonight?' },
    ])
    sendChatMessage.mockResolvedValueOnce({
      reply: 'Got it.',
      intent: 'add_commitment',
      commitment: { id: 'c9', text: 'Gym' },
    })
    let onFocus
    const navigation = {
      navigate: () => {},
      addListener: (event, callback) => {
        if (event === 'focus') onFocus = callback
        return () => {}
      },
    }
    const now = jest.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)

    const screen = await render(<ChatScreen navigation={navigation} route={{}} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await sendViaInput(screen, 'gym at 7 tomorrow')
    await waitFor(() => screen.getByLabelText('Undo Added a todo: Gym'))

    now.mockReturnValue(1_000_000 + 60_000)
    await act(async () => onFocus())
    await waitFor(() => expect(screen.getByText('Still on for the gym tonight?')).toBeTruthy())
    expect(getChatHistory).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText('Undo Added a todo: Gym')).toBeTruthy()
    now.mockRestore()
  })
})
