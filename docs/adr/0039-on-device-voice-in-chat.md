# 0039: Voice in Chat — the phone's own speech recognition and text-to-speech

- **Status:** Accepted
- **Date:** 2026-12-18
- **Deciders:** Tanmay Hatkar
- **Amends:** ADR-0033 (the composer's mic, left out there, is now in)

## Context

The user wants to plan their day by talking to Hyperfocus and hear its
replies spoken back, on the Android app they install from the CI-built APK
(ADR-0035). Voice was built once before, for the web/Capacitor client
(ADR-0012, ADR-0016), and removed with that client (ADR-0024): `mobile/`
has been text-only since, and the Chat screen's mic from the Stitch design
was left out (ADR-0033).

Constraints:

- As soon as possible: no backend work, no new API, no new running cost.
- Android first; the browser preview (ADR-0030) must keep working.
- The private usage log (ADR-0036) never carries chat text.

## Decision

**Voice uses the phone's own speech services (nothing goes to the
Hyperfocus backend), in the Chat screen, feeding the existing chat
pipeline.**

- **Speech-to-text:** `expo-speech-recognition` (57.x, matching Expo SDK
  57), which drives the phone's own recognizer (Google's on Android, the
  Web Speech API in a browser). Its config plugin adds `RECORD_AUDIO` and
  the package-visibility query for Google's recognizer at prebuild, so the
  CI APK build needs no other change. `mobile/src/lib/useVoiceInput.js`
  wraps it: one utterance per tap (`continuous: false`, interim results
  on, the device's locale), partial text into the composer, and the final
  transcript sent as an ordinary chat message when the user stops talking
  or taps the mic again.
- **Text-to-speech:** `expo-speech` (the system TTS engine), wrapped by
  `mobile/src/lib/speech.js`, which reads only a reply's words: markdown,
  links, code and emoji are stripped; receipts and clarify chips are
  separate fields and never read.
- **When replies are read:** a reply to a *spoken* message is read aloud
  while the header's speaker toggle is on (default on; saved per device in
  SecureStore / `localStorage`, `lib/voicePrefs.js`). Any reply can be read
  from its speaker button. Reading stops when the user
  taps the mic, sends a message, turns the toggle off, or leaves the tab.
- **Hands-free loop:** after a reply to a spoken message has been read in
  full, the mic opens again, so a day can be planned by talking back and
  forth. It is self-limiting: hearing nothing ends it, as does leaving the
  tab, stopping the reading, or turning the toggle off; it never re-arms
  after an error reply.
- **Permission:** the first mic tap explains why the mic is needed before
  Android's prompt (Android shows no reason of its own). A refusal shows a
  short note over the composer and typing carries on; nothing else in the
  app needs the mic.
- **No recognizer, no mic:** where `isRecognitionAvailable()` is false the
  mic and the toggle are hidden rather than shown broken.
- **Usage log:** `chat_message_sent` gains `via` (`typed` | `voice` |
  `chip`) and `read_aloud` (bool); the mic permission is logged with the
  existing `permission_result` (`permission: microphone`). No new event
  type, so no backend change. (`input` would have been the obvious key but
  is on the server's forbidden-keys list.)

## Alternatives considered

- **Cloud STT/TTS (Whisper, OpenAI TTS, Google Cloud):** better and
  consistent voices, but a per-use cost, a new backend endpoint for audio
  upload, and latency on every turn — rejected for "as soon as possible"
  and no new cost.
- **`@react-native-voice/voice`:** the older community recognizer; slower
  to follow new React Native and Expo releases. `expo-speech-recognition`
  is an Expo module released in step with each SDK, with events, permission
  helpers and a web fallback in one API.
- **Push-to-talk (hold the mic):** simpler state, but tiring for planning a
  whole day and awkward with one hand; tap-to-start with automatic end of
  speech is what the platform recognizer already does well.
- **Always read every reply aloud:** surprising when typing in a quiet
  room; reading only replies to spoken messages matches how the user is
  talking right now.

## Consequences

### Positive

- The user can plan their day by voice, today, at no running cost.
- The chat pipeline, prompts and backend are unchanged: a spoken message
  is just a message.
- Works offline for TTS; STT works offline where the phone has the
  language's on-device model.

### Negative

- Recognition quality and the voice depend on the phone (Google's
  recognizer may send audio to Google's own service; nothing goes to ours).
- Two more native modules in the APK.
- Reading a reply aloud from its button isn't logged on its own; only
  auto-read replies are visible in the usage log (`read_aloud`).
- The hands-free loop leans on the recognizer's own end-of-speech timing,
  which varies by phone.

## References

- ADR-0012, ADR-0016 (earlier voice, web/Capacitor), ADR-0024 (removed),
  ADR-0033 (mic left out), ADR-0035 (APK), ADR-0036 (usage log).
- https://github.com/jamsch/expo-speech-recognition
- https://docs.expo.dev/versions/v57.0.0/sdk/speech/
