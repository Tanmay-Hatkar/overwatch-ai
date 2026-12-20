/**
 * useVoiceInput.test.js — the recognizer's edge cases (ADR-0039): "Not
 * now" on the mic reason asks nothing, a mic refused for good isn't asked
 * again, recognizer failures are logged and reported, and abort() throws
 * away what was heard. One render for the whole file, as with the
 * ChatScreen tests (see screens/chatScreenTestUtils.js for why).
 */
import { describe, it, expect, jest } from '@jest/globals'
import { renderHook, act } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { ExpoSpeechRecognitionModule as Recognizer } from 'expo-speech-recognition'
import { trackNativeError } from './usageLog'
import { useVoiceInput } from './useVoiceInput'

const emit = (name, event) => act(async () => Recognizer.__emit(name, event))

describe('useVoiceInput — edge cases', () => {
  it('handles refusals, failures and abort without sending anything', async () => {
    const onPartial = jest.fn()
    const onFinal = jest.fn()
    const onError = jest.fn()
    const { result } = await renderHook(() => useVoiceInput({ onPartial, onFinal, onError }))
    expect(result.current.available).toBe(true)

    // "Not now" on the reason: the system is never asked, nothing is reported.
    Recognizer.getPermissionsAsync.mockResolvedValueOnce({ granted: false, status: 'undetermined', canAskAgain: true })
    jest.spyOn(Alert, 'alert').mockImplementationOnce((title, message, buttons) => buttons[0].onPress())
    await act(async () => result.current.start())
    expect(Recognizer.requestPermissionsAsync).not.toHaveBeenCalled()
    expect(Recognizer.start).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()

    // Refused for good: not asked again, reported as not allowed.
    Recognizer.getPermissionsAsync.mockResolvedValueOnce({ granted: false, status: 'denied', canAskAgain: false })
    await act(async () => result.current.start())
    expect(Recognizer.requestPermissionsAsync).not.toHaveBeenCalled()
    expect(onError).toHaveBeenLastCalledWith('not-allowed')

    // The recognizer refusing to start is logged and reported.
    Recognizer.start.mockImplementationOnce(() => {
      throw new Error('busy')
    })
    await act(async () => result.current.start())
    expect(trackNativeError).toHaveBeenCalledWith('expo-speech-recognition', 'start', expect.any(Error))
    expect(onError).toHaveBeenLastCalledWith('failed')
    expect(result.current.listening).toBe(false)

    // A recognizer error mid-utterance keeps the partial unsent.
    await act(async () => result.current.start())
    expect(result.current.listening).toBe(true)
    await emit('result', { isFinal: false, results: [{ transcript: 'call the' }] })
    expect(onPartial).toHaveBeenLastCalledWith('call the')
    await emit('error', { error: 'network', message: 'offline' })
    await emit('end')
    expect(onError).toHaveBeenLastCalledWith('failed')
    expect(onFinal).not.toHaveBeenCalled()
    expect(result.current.listening).toBe(false)

    // abort() throws away what was heard, even if the recognizer ends normally.
    await act(async () => result.current.start())
    await emit('result', { isFinal: false, results: [{ transcript: 'never mind' }] })
    await act(async () => result.current.abort())
    expect(Recognizer.abort).toHaveBeenCalled()
    await emit('error', { error: 'aborted', message: '' })
    await emit('end')
    expect(onFinal).not.toHaveBeenCalled()

    // A permission error from the recognizer itself reads as not allowed.
    await act(async () => result.current.start())
    await emit('error', { error: 'not-allowed', message: '' })
    expect(onError).toHaveBeenLastCalledWith('not-allowed')
    await emit('end')

    // A second start() while the first is still checking the mic is ignored.
    Recognizer.start.mockClear()
    let grant
    Recognizer.getPermissionsAsync.mockImplementationOnce(() => new Promise((resolve) => (grant = resolve)))
    await act(async () => {
      const first = result.current.start()
      const second = result.current.start()
      grant({ granted: true, status: 'granted', canAskAgain: true })
      await Promise.all([first, second])
    })
    expect(Recognizer.start).toHaveBeenCalledTimes(1)
    await emit('end')

    // abort() while the mic check is pending cancels the start.
    Recognizer.start.mockClear()
    Recognizer.getPermissionsAsync.mockImplementationOnce(() => new Promise((resolve) => (grant = resolve)))
    await act(async () => {
      const pending = result.current.start()
      result.current.abort()
      grant({ granted: true, status: 'granted', canAskAgain: true })
      await pending
    })
    expect(Recognizer.start).not.toHaveBeenCalled()
    expect(result.current.listening).toBe(false)

    // ...and a later start() works again.
    await act(async () => result.current.start())
    expect(Recognizer.start).toHaveBeenCalledTimes(1)
    await emit('end')
  })
})
