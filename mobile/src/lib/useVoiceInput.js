/**
 * useVoiceInput.js — speech-to-text for the Chat composer (ADR-0039).
 *
 * Wraps expo-speech-recognition, which drives the phone's own speech
 * recognizer (Google's on Android, the Web Speech API in a browser). It
 * costs nothing on our backend: what arrives is plain text, sent through
 * the same chat pipeline as a typed message.
 *
 * One utterance per start(): partial transcripts stream to onPartial while
 * the user talks, and when they stop talking (or stop() is called) the
 * final transcript goes to onFinal once. Problems go to onError with a
 * short code: 'not-allowed' (no mic permission), 'no-speech' (heard
 * nothing), or 'failed'.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Platform } from 'react-native'
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition'
import { trackNativeError, trackPermission } from './usageLog'

/** Recognizer language when the device's can't be read. */
export const FALLBACK_LANG = 'en-US'

const MODULE = 'expo-speech-recognition'
const QUIET_ERRORS = new Set(['no-speech', 'speech-timeout'])
const PERMISSION_ERRORS = new Set(['not-allowed', 'service-not-allowed'])

/** Whether this device has a speech recognizer at all. */
function recognitionAvailable() {
  try {
    return !!ExpoSpeechRecognitionModule.isRecognitionAvailable()
  } catch {
    return false
  }
}

/** The device's language, e.g. 'en-IN', so accents are recognized well. */
function deviceLang() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || FALLBACK_LANG
  } catch {
    return FALLBACK_LANG
  }
}

/**
 * Before the system's first mic prompt, say why it's asked (Android shows
 * no reason of its own). Resolves true to go on to the system prompt.
 */
function confirmMicRationale() {
  if (Platform.OS === 'web') return Promise.resolve(true) // the browser explains
  return new Promise((resolve) => {
    Alert.alert(
      'Talk to Hyperfocus',
      "To hear your plans, Hyperfocus needs the microphone. It only listens while the mic button is on, and your phone's speech service turns what you say into text.",
      [
        { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Continue', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    )
  })
}

/**
 * Make sure the mic may be used, asking (with a reason first) if it hasn't
 * been decided yet.
 *
 * Returns:
 *   'granted', 'denied' (refused now or before) or 'cancelled' (the user
 *   chose "Not now" on the reason, so the system was never asked).
 */
async function ensureMicPermission() {
  try {
    const current = await ExpoSpeechRecognitionModule.getPermissionsAsync()
    if (current?.granted) return 'granted'
    if (current?.canAskAgain === false) return 'denied'
    if (current?.status === 'undetermined' && !(await confirmMicRationale())) return 'cancelled'
    const asked = await ExpoSpeechRecognitionModule.requestPermissionsAsync()
    trackPermission('microphone', !!asked?.granted)
    return asked?.granted ? 'granted' : 'denied'
  } catch (error) {
    trackNativeError(MODULE, 'permission', error)
    return 'denied'
  }
}

/**
 * Speech-to-text for one utterance at a time.
 *
 * Args:
 *   callbacks: {onPartial(text), onFinal(text), onError(code)}; the latest
 *     ones passed are always used, so they may close over render state.
 *
 * Returns:
 *   {available, listening, start(), stop(), abort()}: start() asks for the
 *   mic if needed and listens (a second call while one is starting or
 *   listening is ignored); stop() finishes and delivers what was heard;
 *   abort() stops and throws it away, or cancels a start still asking.
 */
export function useVoiceInput(callbacks) {
  const [available] = useState(recognitionAvailable)
  const [listening, setListening] = useState(false)
  const callbacksRef = useRef(callbacks)
  callbacksRef.current = callbacks
  // This utterance's latest transcript, and whether it has been handed
  // over (or thrown away) already, so it's delivered at most once.
  const transcriptRef = useRef('')
  const settledRef = useRef(true)
  const listeningRef = useRef(false)
  // The start() still waiting on the mic permission, so a second start()
  // is ignored and abort() can cancel it before the mic opens.
  const pendingStartRef = useRef(null)

  const setActive = useCallback((value) => {
    listeningRef.current = value
    setListening(value)
  }, [])

  const deliver = useCallback((text) => {
    if (settledRef.current) return
    settledRef.current = true
    if (text) callbacksRef.current?.onFinal?.(text)
  }, [])

  useEffect(() => {
    const subs = [
      ExpoSpeechRecognitionModule.addListener('start', () => setActive(true)),
      ExpoSpeechRecognitionModule.addListener('result', (event) => {
        if (settledRef.current) return
        const text = (event?.results?.[0]?.transcript ?? '').trim()
        transcriptRef.current = text
        if (event?.isFinal) deliver(text)
        else if (text) callbacksRef.current?.onPartial?.(text)
      }),
      ExpoSpeechRecognitionModule.addListener('error', (event) => {
        const code = event?.error
        if (code === 'aborted' || settledRef.current) return
        settledRef.current = true // keep a half-heard sentence in the input, unsent
        if (PERMISSION_ERRORS.has(code)) callbacksRef.current?.onError?.('not-allowed')
        else if (QUIET_ERRORS.has(code)) callbacksRef.current?.onError?.('no-speech')
        else {
          trackNativeError(MODULE, 'recognize', new Error(`${code}: ${event?.message ?? ''}`))
          callbacksRef.current?.onError?.('failed')
        }
      }),
      ExpoSpeechRecognitionModule.addListener('end', () => {
        setActive(false)
        deliver(transcriptRef.current)
      }),
    ]
    return () => {
      subs.forEach((sub) => sub?.remove?.())
      pendingStartRef.current = null
      if (listeningRef.current && !settledRef.current) {
        settledRef.current = true
        try {
          ExpoSpeechRecognitionModule.abort()
        } catch {
          // already stopped
        }
      }
    }
  }, [deliver, setActive])

  const start = useCallback(async () => {
    if (!available || listeningRef.current || pendingStartRef.current) return
    const attempt = {}
    pendingStartRef.current = attempt
    const permission = await ensureMicPermission()
    if (pendingStartRef.current !== attempt) return
    pendingStartRef.current = null
    if (permission !== 'granted') {
      if (permission === 'denied') callbacksRef.current?.onError?.('not-allowed')
      return
    }
    transcriptRef.current = ''
    settledRef.current = false
    try {
      ExpoSpeechRecognitionModule.start({
        lang: deviceLang(),
        interimResults: true,
        continuous: false,
        addsPunctuation: true,
      })
      setActive(true)
    } catch (error) {
      settledRef.current = true
      trackNativeError(MODULE, 'start', error)
      callbacksRef.current?.onError?.('failed')
    }
  }, [available, setActive])

  const stop = useCallback(() => {
    if (!listeningRef.current) return
    try {
      ExpoSpeechRecognitionModule.stop()
    } catch (error) {
      trackNativeError(MODULE, 'stop', error)
      setActive(false)
      deliver(transcriptRef.current)
    }
  }, [deliver, setActive])

  const abort = useCallback(() => {
    pendingStartRef.current = null
    if (!listeningRef.current) return
    settledRef.current = true
    try {
      ExpoSpeechRecognitionModule.abort()
    } catch (error) {
      trackNativeError(MODULE, 'abort', error)
      setActive(false)
    }
  }, [setActive])

  return { available, listening, start, stop, abort }
}
