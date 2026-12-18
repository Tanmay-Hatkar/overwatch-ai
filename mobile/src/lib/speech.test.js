/**
 * speech.test.js — replies are read aloud as plain words, and the phone's
 * TTS engine failing never throws into chat (ADR-0039).
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import * as Speech from 'expo-speech'
import { trackNativeError } from './usageLog'
import { MAX_SPOKEN_CHARS, speak, speakableText, stopSpeaking } from './speech'

beforeEach(() => jest.clearAllMocks())

describe('speakableText', () => {
  it('strips markdown, links, code and emoji down to the words', () => {
    const reply = [
      '## Your evening',
      '- **Gym** at 6pm 💪',
      '- Call _mom_ at [8pm](https://cal.example/8pm)',
      'See `notes` or https://example.com/x',
      '```',
      'debug block',
      '```',
    ].join('\n')
    expect(speakableText(reply)).toBe('Your evening Gym at 6pm Call mom at 8pm See notes or')
  })

  it('keeps ordinary punctuation and words with underscores or asterisks in them', () => {
    expect(speakableText("Got it — calling mom Wednesday at 3pm. Isn't that *great*?")).toBe(
      "Got it — calling mom Wednesday at 3pm. Isn't that great?",
    )
    expect(speakableText('Renamed it to snake_case_name, and _this_ is new')).toBe(
      'Renamed it to snake case name, and this is new',
    )
    expect(speakableText('2*3 and 4*5')).toBe('2 3 and 4 5')
  })

  it('returns empty text for non-strings and caps very long replies', () => {
    expect(speakableText(undefined)).toBe('')
    expect(speakableText('   ')).toBe('')
    expect(speakableText('a'.repeat(MAX_SPOKEN_CHARS + 50))).toHaveLength(MAX_SPOKEN_CHARS)
  })
})

describe('speak / stopSpeaking', () => {
  it('interrupts what is playing, then reads the text with the callbacks', () => {
    const onDone = jest.fn()
    const onStopped = jest.fn()
    expect(speak('Hello there', { onDone, onStopped })).toBe(true)
    expect(Speech.stop).toHaveBeenCalled()
    const [text, options] = Speech.speak.mock.calls[0]
    expect(text).toBe('Hello there')
    options.onDone()
    expect(onDone).toHaveBeenCalled()
    options.onError(new Error('engine gone'))
    expect(onStopped).toHaveBeenCalled()
    expect(trackNativeError).toHaveBeenCalledWith('expo-speech', 'speak', expect.any(Error))
  })

  it('does nothing for empty text', () => {
    expect(speak('')).toBe(false)
    expect(Speech.speak).not.toHaveBeenCalled()
  })

  it('never throws when the engine does', () => {
    Speech.speak.mockImplementationOnce(() => {
      throw new Error('no TTS engine')
    })
    expect(speak('Hello')).toBe(false)
    Speech.stop.mockImplementationOnce(() => {
      throw new Error('no TTS engine')
    })
    expect(() => stopSpeaking()).not.toThrow()
    expect(trackNativeError).toHaveBeenCalledTimes(2)
  })
})
