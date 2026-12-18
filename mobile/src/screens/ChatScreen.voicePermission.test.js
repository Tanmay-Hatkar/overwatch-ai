/**
 * ChatScreen.voicePermission.test.js — the first mic tap explains why the
 * mic is needed before Android asks, and a refusal falls back to typing
 * with a note instead of listening. One scenario per file deliberately;
 * see chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition'
import { trackPermission } from '../lib/usageLog'
import ChatScreen, { VOICE_NOTICES } from './ChatScreen'
import { navigation, pressMic } from './chatScreenTestUtils'

describe('ChatScreen — mic permission', () => {
  it('gives the reason, asks, and on refusal shows a note and keeps typing', async () => {
    ExpoSpeechRecognitionModule.getPermissionsAsync.mockResolvedValueOnce({
      granted: false,
      status: 'undetermined',
      canAskAgain: true,
    })
    ExpoSpeechRecognitionModule.requestPermissionsAsync.mockResolvedValueOnce({
      granted: false,
      status: 'denied',
      canAskAgain: false,
    })
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
      buttons.find((b) => b.text === 'Continue').onPress()
    })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await pressMic(screen)

    await waitFor(() => screen.getByText(VOICE_NOTICES['not-allowed']))
    expect(alert).toHaveBeenCalledWith('Talk to Hyperfocus', expect.stringContaining('microphone'), expect.any(Array), expect.any(Object))
    expect(ExpoSpeechRecognitionModule.requestPermissionsAsync).toHaveBeenCalled()
    expect(trackPermission).toHaveBeenCalledWith('microphone', false)
    expect(ExpoSpeechRecognitionModule.start).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('Talk to Hyperfocus…').props.editable).toBe(true)
  })
})
