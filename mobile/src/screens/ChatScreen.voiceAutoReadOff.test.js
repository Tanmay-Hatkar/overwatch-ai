/**
 * ChatScreen.voiceAutoReadOff.test.js — the header's speaker toggle turns
 * reading replies aloud off, saves that on the device, and a spoken
 * message is then answered in text only. One scenario per file
 * deliberately; see chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor, fireEvent, act } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))
jest.mock('../lib/voicePrefs', () => ({
  AUTO_READ_DEFAULT: true,
  readAutoRead: jest.fn(() => Promise.resolve(true)),
  writeAutoRead: jest.fn(() => Promise.resolve()),
}))

import * as Speech from 'expo-speech'
import { sendChatMessage } from '../api'
import { track } from '../lib/usageLog'
import { writeAutoRead } from '../lib/voicePrefs'
import ChatScreen from './ChatScreen'
import { emitSpeech, navigation, pressMic, speechResult } from './chatScreenTestUtils'

describe('ChatScreen — read replies aloud turned off', () => {
  it('saves the choice and leaves replies to spoken messages silent', async () => {
    sendChatMessage.mockResolvedValueOnce({ reply: 'Noted.', intent: 'chat' })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByLabelText('Read replies aloud: on'))

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Read replies aloud: on'))
    })
    expect(screen.getByLabelText('Read replies aloud: off')).toBeTruthy()
    expect(writeAutoRead).toHaveBeenCalledWith(false)

    await pressMic(screen)
    await emitSpeech('result', speechResult('note that I slept badly', true))
    await waitFor(() => screen.getByText('Noted.'))
    expect(Speech.speak).not.toHaveBeenCalled()
    const sent = track.mock.calls.find(([type]) => type === 'chat_message_sent')[1]
    expect(sent).toEqual(expect.objectContaining({ via: 'voice', read_aloud: false }))
  })
})
