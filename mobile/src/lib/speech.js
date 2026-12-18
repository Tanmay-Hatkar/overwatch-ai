/**
 * speech.js — reads chat replies aloud with the phone's own text-to-speech
 * engine (expo-speech; ADR-0039). Nothing leaves the device and nothing
 * costs a call to our backend or an LLM.
 *
 *   speakableText(content)       a reply as plain words worth hearing
 *   speak(text, callbacks)       read it (stops anything already playing)
 *   stopSpeaking()               stop reading
 *
 * Every native call is wrapped: a phone with no TTS engine just stays
 * quiet, and the failure is logged as a native error (ADR-0036).
 */
import * as Speech from 'expo-speech'
import { trackNativeError } from './usageLog'

/** Longest text handed to the engine; Android refuses longer input. */
export const MAX_SPOKEN_CHARS = 3900

const MARKDOWN_RULES = [
  [/```[\s\S]*?```/g, ' '], // code blocks: not worth hearing
  [/`([^`]*)`/g, '$1'], // inline code: keep the words
  [/!\[[^\]]*\]\([^)]*\)/g, ' '], // images
  [/\[([^\]]+)\]\([^)]*\)/g, '$1'], // links: keep the label
  [/https?:\/\/\S+/g, ' '], // bare URLs
  [/^\s{0,3}#{1,6}\s+/gm, ''], // headings
  [/^\s{0,3}>\s?/gm, ''], // quotes
  [/^\s*[-*+•]\s+/gm, ''], // bullets
  [/(\*\*|__)(.*?)\1/g, '$2'], // bold
  [/(^|\W)(\*|_)(\S(?:.*?\S)?)\2(?=\W|$)/g, '$1$3'], // italics
  [/~~(.*?)~~/g, '$1'], // strikethrough
  [/[*_#>|~]/g, ' '], // stray markup
]

// Emoji and pictographs: the engine either skips them or reads their names.
const PICTOGRAPHS = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu

/**
 * A reply as the words worth hearing: markdown, links, code and emoji are
 * stripped, and whitespace is collapsed. Receipts and clarify chips are
 * separate fields on a turn, so they never reach here.
 *
 * Args:
 *   content: the reply text, possibly with markdown.
 *
 * Returns:
 *   Plain text, at most MAX_SPOKEN_CHARS long ('' when nothing is left).
 */
export function speakableText(content) {
  if (typeof content !== 'string') return ''
  let text = content
  for (const [pattern, replacement] of MARKDOWN_RULES) text = text.replace(pattern, replacement)
  text = text.replace(PICTOGRAPHS, ' ').replace(/\s+/g, ' ').trim()
  return text.length > MAX_SPOKEN_CHARS ? text.slice(0, MAX_SPOKEN_CHARS) : text
}

/**
 * Read text aloud, interrupting anything already being read.
 *
 * Args:
 *   text: plain text (see speakableText). Empty text is not spoken.
 *   callbacks: optional {onDone, onStopped}; onDone runs when reading
 *     finishes by itself, onStopped when it was cut short or failed.
 *
 * Returns:
 *   true if the engine accepted the text, false otherwise.
 */
export function speak(text, { onDone, onStopped } = {}) {
  if (!text) return false
  try {
    Speech.stop()
    Speech.speak(text, {
      onDone,
      onStopped,
      onError: (error) => {
        trackNativeError('expo-speech', 'speak', error)
        onStopped?.()
      },
    })
    return true
  } catch (error) {
    trackNativeError('expo-speech', 'speak', error)
    return false
  }
}

/** Stop reading aloud. Never throws. */
export function stopSpeaking() {
  try {
    const stopped = Speech.stop()
    stopped?.catch?.((error) => trackNativeError('expo-speech', 'stop', error))
  } catch (error) {
    trackNativeError('expo-speech', 'stop', error)
  }
}
