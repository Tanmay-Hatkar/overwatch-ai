/**
 * ChatScreen.readAloud.test.js — any reply can be read aloud from its
 * speaker button (as plain words) and stopped from the same button; a
 * long-press on the bubble reads it too. One scenario per file
 * deliberately; see chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor, fireEvent, act } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() =>
    Promise.resolve([
      { role: 'user', content: 'what is next?' },
      { role: 'assistant', content: 'Next: **call mom** at [3pm](https://x.example).' },
    ]),
  ),
}))

import * as Speech from 'expo-speech'
import ChatScreen from './ChatScreen'
import { navigation } from './chatScreenTestUtils'

describe('ChatScreen — read a reply aloud', () => {
  it('reads the reply from its button, stops it, and reads it on long-press', async () => {
    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByLabelText('Read aloud'))
    expect(screen.getAllByLabelText('Read aloud')).toHaveLength(1) // not on the user's own message

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Read aloud'))
    })
    expect(Speech.speak).toHaveBeenCalledWith('Next: call mom at 3pm.', expect.any(Object))

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Stop reading aloud'))
    })
    expect(Speech.stop).toHaveBeenCalled()
    expect(screen.getByLabelText('Read aloud')).toBeTruthy()

    await act(async () => {
      fireEvent(screen.getByText('Next: **call mom** at [3pm](https://x.example).'), 'longPress')
    })
    expect(Speech.speak).toHaveBeenCalledTimes(2)
  })
})
