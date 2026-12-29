# 0034: Android distraction guard — accessibility service, on-device rules, plan-aware nudge

- **Status:** Accepted; the nudge's wording (decision 4) is superseded by ADR-0046
- **Date:** 2026-11-30
- **Deciders:** Tanmay Hatkar

## Context

ADR-0029 gave clients today's guarded blocks and the user's distraction
targets, and accepts only outcomes back. The phone still couldn't notice a
distraction. To notice one, Android has to say which app is in the
foreground. It offers two ways: Usage Access (polling) and an
AccessibilityService (events). Google Play allows accessibility use outside
assistive tools only with a prominent in-app disclosure and affirmative
consent, and the Play Console declaration.

## Decision

A new Expo native module, `mobile/modules/focus-guard` (Kotlin), patterned
on `ring-alarm`:

1. **The narrowest accessibility service.** `FocusGuardService` subscribes
   only to `TYPE_WINDOW_STATE_CHANGED`, with `canRetrieveWindowContent=false`,
   no gestures and no key filtering. It reads only `event.packageName`. It
   never stores, logs or sends that name. Its only action is opening this
   app's own `NudgeActivity`.
2. **Deterministic rules, ported.** `FocusRules.kt` is a pure port of
   `focus_rules.py` (`active_block`, `target_matches` for
   `android_package`, `is_distracting`): something is distracting iff a
   guarded block is running (`[start, end)`) and the package is one of the
   user's `android_package` targets. JVM unit tests mirror the Python
   tables. No LLM.
3. **The plan is cached on the device.** JS fetches `GET /focus/today`
   (Today screen load, app start, target changes, consent) and hands the
   native side epoch-ms blocks plus packages (`toNativePlan`). The service
   evaluates the cached copy, so guarding works offline and while JS is dead.
4. **A plan-aware nudge.** A full-screen, quiet activity shows the block's
   `reminder_phrase` with *Go now* (`went_back`, goes to the home screen),
   *Move it* (`moved`, opens Overwatch with that block's edit sheet), and
   *5 min* (`snoozed`, once per occurrence). Back, Home or leaving counts as
   `dismissed`. `NudgePolicy.kt` (pure, tested) sets the quiet windows: a
   10 s launch debounce, 2 min re-arm after went_back/dismissed, 5 min
   snooze, and silence for the rest of the occurrence after moved.
   Occurrences are keyed `(id, start)`.
5. **Outcomes only, via a queue.** Answers are queued natively (block id,
   outcome, time), and a payload-less `nudgeAnswered` signal makes a live
   bridge drain the queue. A cold start drains it on init. JS posts exactly
   `{block_id, outcome, occurred_at}`. An offline outbox retries network or
   5xx failures and drops 4xx ones.
6. **Consent first.** A standalone disclosure screen states what is read,
   how it is used and what leaves the phone. Nothing is enabled until the
   user taps "Agree and continue". Consent is versioned
   (`DISCLOSURE_VERSION`) and also gates evaluation natively (`setEnabled`),
   so withdrawing it in-app stops the guard immediately, even if the
   service is still on in Settings.

## Alternatives considered

- **Usage Access (UsageStatsManager) polling:** deferred to a fallback.
  Polling is laggy and costs battery, and it still needs a special
  permission.
- **Reading window content to detect in-app sections (e.g. Reels):**
  rejected. That is content reading, which goes far beyond what the rule
  needs.
- **Blocking or force-closing the app (global BACK/HOME actions):**
  rejected. The service takes no automated actions. The user chooses on
  the nudge.
- **Live event payloads plus a persisted queue (the ring-alarm pattern):**
  rejected here, because it can deliver an answer twice. The queue is the
  single source.

## Consequences

### Positive

- Distractions are caught on the device without the server ever learning
  which apps the user opens.
- The phone and the server share one tested definition of "distracting".

### Negative

- The plan only refreshes when the app runs. A new day's blocks aren't
  guarded until Overwatch is opened (no background fetch yet).
- Play release needs the accessibility declaration in the Play Console.
- The Kotlin and Python rules must be kept in step by hand, with the tests
  as the tripwire.

## References

- ADR-0019 (ring alarm), ADR-0027 (timed blocks), ADR-0029 (focus rules)
- `mobile/modules/focus-guard/`, `mobile/src/lib/focusGuard.js`
