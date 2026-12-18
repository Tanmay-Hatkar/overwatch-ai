/**
 * ChatScreen.voiceTapStop.test.js — tapping the mic again sends what has
 * been heard so far, and leaving the tab stops a reply being read (and
 * the mic). One scenario per file deliberately; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor, act } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import * as Speech from 'expo-speech'
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition'
import { sendChatMessage } from '../api'
import ChatScreen from './ChatScreen'
import { emitSpeech, pressMic, speechResult } from './chatScreenTestUtils'

describe('ChatScreen — voice, tap to stop and leaving the tab', () => {
  it('sends the partial transcript on a second tap and goes quiet on blur', async () => {
    sendChatMessage.mockResolvedValueOnce({ reply: 'Sure, planning your evening.', intent: 'chat' })
    const listeners = {}
    const navigation = {
      navigate: () => {},
      addListener: jest.fn((name, fn) => {
        listeners[name] = fn
        return () => {}
      }),
    }

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))

    await pressMic(screen)
    await emitSpeech('result', speechResult('plan my evening', false))
    await pressMic(screen)
    expect(ExpoSpeechRecognitionModule.stop).toHaveBeenCalled()
    expect(Speech.stop).toHaveBeenCalled() // tapping the mic silences any reading

    // Android's recognizer can end without a final result after stop().
    await emitSpeech('end')
    await waitFor(() => expect(sendChatMessage).toHaveBeenCalledTimes(1))
    expect(sendChatMessage.mock.calls[0][0]).toBe('plan my evening')

    await waitFor(() => screen.getByLabelText('Stop reading aloud'))
    Speech.stop.mockClear()
    await act(async () => {
      listeners.blur()
    })
    expect(Speech.stop).toHaveBeenCalled()
    expect(screen.queryByLabelText('Stop reading aloud')).toBeNull()

    // The reading was cut short, so it never re-opens the mic.
    await act(async () => {
      Speech.speak.mock.calls[0][1].onDone()
    })
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(1)
  })
})
