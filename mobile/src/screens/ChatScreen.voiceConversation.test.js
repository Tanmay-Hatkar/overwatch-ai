/**
 * ChatScreen.voiceConversation.test.js — talking to Hyperfocus (ADR-0039):
 * the mic shows what's heard as it's heard, sends it when the user stops
 * talking, reads the reply aloud as plain words, then listens again. One
 * scenario per file deliberately; see chatScreenTestUtils.js for why.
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
import { track } from '../lib/usageLog'
import ChatScreen from './ChatScreen'
import { emitSpeech, navigation, pressMic, speechResult } from './chatScreenTestUtils'

describe('ChatScreen — voice conversation', () => {
  it('sends what was said, reads the reply aloud, then listens again', async () => {
    sendChatMessage.mockResolvedValueOnce({
      reply: '**Got it** — gym at 6pm 💪',
      intent: 'add_commitment',
      commitment: { id: 'c1', text: 'Gym', due_at: '2026-12-18T18:00:00Z', duration_minutes: 60 },
    })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))

    await pressMic(screen)
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledWith(
      expect.objectContaining({ interimResults: true, continuous: false }),
    )
    await emitSpeech('start')
    expect(screen.getByLabelText('Stop listening and send')).toBeTruthy()

    await emitSpeech('result', speechResult('gym at', false))
    expect(screen.getByDisplayValue('gym at')).toBeTruthy()
    expect(sendChatMessage).not.toHaveBeenCalled()

    await emitSpeech('result', speechResult('gym at 6pm today', true))
    await emitSpeech('end')
    await waitFor(() => expect(sendChatMessage).toHaveBeenCalledTimes(1))
    expect(sendChatMessage.mock.calls[0][0]).toBe('gym at 6pm today')

    await waitFor(() => expect(Speech.speak).toHaveBeenCalled())
    const [spoken, options] = Speech.speak.mock.calls[0]
    expect(spoken).toBe('Got it — gym at 6pm')
    expect(screen.getByLabelText('Stop reading aloud')).toBeTruthy()

    const sent = track.mock.calls.find(([type]) => type === 'chat_message_sent')[1]
    expect(sent).toEqual(expect.objectContaining({ via: 'voice', read_aloud: true, ok: true }))

    await act(async () => {
      options.onDone()
    })
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(2)
    expect(screen.queryByLabelText('Stop reading aloud')).toBeNull()
  })
})
