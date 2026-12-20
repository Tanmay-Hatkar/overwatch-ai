/**
 * ChatScreen.llmUnavailable.test.js — when every LLM provider fails the
 * backend answers 503, and the chat shows a friendly error bubble instead
 * of leaving the user's message unanswered. One scenario per file; see
 * chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { sendChatMessage } from '../api'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

describe('ChatScreen — LLM unavailable', () => {
  it('answers the message with a friendly error when the backend returns 503', async () => {
    const err = new Error('HTTP 503: Service Unavailable')
    err.status = 503
    sendChatMessage.mockRejectedValueOnce(err)

    const screen = await render(<ChatScreen navigation={navigation} />)
    await sendViaInput(screen, 'Remind me to call mom at 6')

    await waitFor(() =>
      screen.getByText("I'm having trouble thinking right now. Try again in a moment."),
    )
    expect(screen.getByText('Remind me to call mom at 6')).toBeTruthy()
    // The composer is usable again, so the user can resend.
    expect(screen.getByTestId('chat-send-button')).toBeTruthy()
  })
})
