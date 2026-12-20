# 0032: First-run onboarding — a skippable walkthrough remembered per device

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Tanmay Hatkar

## Context

A new user signs in and lands on Today with no explanation of how
Overwatch works. The core loop — say what you'll do in chat, see it on
Today, keep weekly goals moving, get pulled back by reminders at the time
you said — isn't obvious from an empty screen. The web preview (ADR-0030)
makes this sharper: visitors arrive with no context at all, and the
preview's behavior differs from the app (sample data, nothing saved, no
reminders).

## Decision

**Show a short, skippable walkthrough over Today the first time a device
opens the app, remember on the device that it was seen, and let "How it
works" replay it.**

- **Four cards**, one per step of the core loop, with Back/Next, a Skip on
  every card, and "Got it" on the last. The web preview gets its own
  wording: it says the data is a sample, chat won't save anything, and
  reminders only come from the Android app.
- **One-tap example.** The last card's button opens Chat with an example
  ("Call mom tomorrow at 3pm") already typed. It is only a draft: nothing
  is sent until the user taps send, so the example never creates a real
  commitment by accident.
- **Remembered per device, locally.** A flag in SecureStore on Android and
  in `localStorage` in the browser, behind `mobile/src/onboarding/`. An
  unreadable flag counts as "not seen" — the worst case is seeing the
  walkthrough again, never a broken app.
- **Owned by Today.** Today is where every session lands, including the
  preview, so the walkthrough lives there (`useOnboarding` +
  `OnboardingModal`) and a "How it works" header button replays it.

## Alternatives considered

- **Store the flag on the user's account (backend).** Would follow a user
  across devices, but needs a schema change and an API endpoint for a
  convenience, and the web preview never reaches the backend. Rejected
  for now; revisit if multi-device users ask.
- **Add `@react-native-async-storage/async-storage`.** The usual place for
  a preference, but a new native dependency means a new Android build;
  SecureStore is already linked and fine for one small value.
- **Auto-send the example message.** One tap fewer, but on Android it
  would create a real commitment the user didn't ask for. Rejected in
  favor of a pre-typed draft.
- **Coach marks over the live UI.** Richer, but fragile across screen
  sizes and the web layout, and more than a basic onboarding needs.

## Consequences

### Positive

- New users and preview visitors get the core loop explained in four
  short cards, and can replay it any time.
- No backend, schema or dependency changes.

### Negative

- Per device, not per account: a user who reinstalls, signs in on a new
  phone, or clears browser storage sees it again.
- The walkthrough's text describes screens in words; when Today's header
  or the goals entry point changes, `onboardingSteps.js` must change too.

## References

- ADR-0030 (web preview surface), ADR-0028 (Today screen), ADR-0026
  (weekly rate goals).
