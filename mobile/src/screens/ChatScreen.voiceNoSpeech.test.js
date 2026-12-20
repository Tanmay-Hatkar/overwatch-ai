/**
 * ChatScreen.voiceNoSpeech.test.js — when the recognizer hears nothing,
 * nothing is sent and a short note says to try again; typing clears it.
 * One scenario per file deliberately; see chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor, fireEvent, act } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { sendChatMessage } from '../api'
import ChatScreen, { VOICE_NOTICES } from './ChatScreen'
import { emitSpeech, navigation, pressMic } from './chatScreenTestUtils'

describe('ChatScreen — voice heard nothing', () => {
  it('sends nothing and shows a try-again note until the user types', async () => {
    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))

    await pressMic(screen)
    await emitSpeech('error', { error: 'no-speech', message: 'No speech' })
    await emitSpeech('end')

    expect(screen.getByText(VOICE_NOTICES['no-speech'])).toBeTruthy()
    expect(sendChatMessage).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Speak a message')).toBeTruthy()

    await act(async () => {
      fireEvent.changeText(screen.getByPlaceholderText('Talk to Hyperfocus…'), 'gym')
    })
    expect(screen.queryByText(VOICE_NOTICES['no-speech'])).toBeNull()
  })
})
