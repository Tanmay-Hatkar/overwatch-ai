/**
 * ChatScreen.draft.test.js — opened from the walkthrough's example button,
 * chat starts with the example typed but not sent (ADR-0032). One scenario
 * per file; see chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { sendChatMessage } from '../api'
import ChatScreen from './ChatScreen'
import { navigation } from './chatScreenTestUtils'

describe('ChatScreen — draft from the walkthrough', () => {
  it('prefills the input with the draft and waits for the user to send', async () => {
    const screen = await render(
      <ChatScreen navigation={navigation} route={{ params: { draft: 'Call mom tomorrow at 3pm' } }} />,
    )
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    expect(screen.getByPlaceholderText('Talk to Hyperfocus…').props.value).toBe('Call mom tomorrow at 3pm')
    expect(sendChatMessage).not.toHaveBeenCalled()
  })
})
