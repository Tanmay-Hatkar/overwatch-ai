/**
 * ChatScreen.voiceUnavailable.test.js — on a phone or browser with no
 * speech recognizer, the mic and the auto-read toggle are not shown
 * rather than offered broken. One scenario per file deliberately; see
 * chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition'
import ChatScreen from './ChatScreen'
import { navigation } from './chatScreenTestUtils'

describe('ChatScreen — no speech recognizer', () => {
  it('hides the mic and the read-aloud toggle', async () => {
    ExpoSpeechRecognitionModule.isRecognitionAvailable.mockReturnValue(false)

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))

    expect(screen.queryByTestId('chat-mic-button')).toBeNull()
    expect(screen.queryByLabelText(/Read replies aloud/)).toBeNull()
    expect(screen.getByTestId('chat-send-button')).toBeTruthy()
  })
})
