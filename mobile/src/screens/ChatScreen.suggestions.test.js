/**
 * ChatScreen.suggestions.test.js — a suggestion chip types its starter
 * into the composer without sending it. One scenario per file; see
 * chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { sendChatMessage } from '../api'
import ChatScreen from './ChatScreen'
import { navigation } from './chatScreenTestUtils'

describe('ChatScreen — suggestion chips', () => {
  it('types the starter in and leaves sending to the user', async () => {
    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByLabelText('Type: Plan my evening'))

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Type: Plan my evening'))
    })

    expect(screen.getByPlaceholderText('Talk to Hyperfocus…').props.value).toBe('Plan my evening')
    expect(sendChatMessage).not.toHaveBeenCalled()
    // The chips step aside once there's something in the composer.
    expect(screen.queryByLabelText("Type: What's next?")).toBeNull()
  })
})
