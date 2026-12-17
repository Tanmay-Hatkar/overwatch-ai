# 0036: Private usage log — app events and errors to our own backend, daily summary

- **Status:** Accepted
- **Date:** 2026-12-16
- **Deciders:** Tanmay Hatkar
- **Amends:** ADR-0029 and ADR-0034 (only while the usage log is on: see below)

## Context

The developer installs the app on their own Android phone and uses it every
day, and wants that real use watched so the app can be improved from it:
when a nudge fired and whether they went back or ignored it, which apps
pulled them away, how often blocks get moved or skipped, which screens they
open. They also want problems they hit to be visible from the backend,
without pasting anything: "if I see some issue I don't want to paste stuff
here and show it to you. You can directly look at it from the database."

Until now nothing recorded this. ADR-0029 kept the server to outcome-only
focus events, and ADR-0034 kept the distracting app's package name on the
phone. Both were product privacy choices for users in general. The open
question of an on-device-only privacy model for other users stays open; it
is revisited before anyone else uses the app.

## Decision

1. **Our own backend, no third-party analytics.** A new `usage_events`
   table (migration 016) and `/usage` routes, in the usual layers:
   `UsageRepository` (SQL) → `UsageService` (validation, ingest, export) and
   the pure `usage_summary.summarize_day` → `routes/usage.py`.
2. **Batched, idempotent ingest.** `POST /usage/events` takes up to 200
   events `{id, type, occurred_at, properties}`. Each event is validated on
   its own: a bad one is counted as rejected and dropped, not the whole
   batch (an offline queue would retry a failing batch forever). The client
   id is unique per user, so a retried upload never stores an event twice.
   Timestamps more than 10 minutes in the future or over 30 days old are
   rejected.
3. **Privacy by structure, not by promise.** `type` must be one of the
   known names in `models/usage.py`. `properties` is a flat object of short
   scalars (strings up to 120 characters). Keys that would carry what the
   user wrote (`text`, `title`, `body`, `reply`, `phrase`, `url`, ...) are
   rejected on every event. Only error events may carry a longer `message`
   or `stack`. Chat is logged as length and outcome; plans as ids, timing
   and which fields changed, never values. Package names and site domains of
   detected distractions are allowed.
4. **Errors are events.** `client_error` (JS exceptions via React Native's
   global handler, unhandled promise rejections in release builds, with the
   stack and current screen), `api_error` (method, endpoint with ids and
   query stripped, status or network failure, latency) and `native_error`
   (focus guard, notifications; module, operation, message).
5. **The phone queues, never blocks.** `mobile/src/lib/usageLog.js` keeps
   events in memory and in a small JSON file (`expo-file-system`; SecureStore
   caps values near 2 KB), uploads in batches of 100 every minute, when the
   app goes to the background, and when 100 are waiting. Offline, 401 and
   5xx keep events for later; other 4xx drop the batch. Failures are
   silent. Nothing is recorded while signed out. Sign-out tries a last
   upload, then forgets the queue and the on/off answer, so nothing is sent
   under the next account and that account is asked afresh. The web preview
   never logs.
6. **The Android guard reports what only it sees.** While JS has switched
   the usage log on, the accessibility service queues
   `distraction_detected` (package, block, whether it nudged) once per entry
   into a distracting app, `nudge_shown`, and the nudge's `nudge_response`
   with time to respond. Back is `dismissed`; leaving without choosing is
   `ignored`. `POST /focus/events` is unchanged (still outcome only).
7. **Owner only, plus one switch.** Only the owner account
   (`USAGE_REPORT_EMAIL`, matched ignoring case) is ever logged; with it
   unset nobody is. `USAGE_LOG_ENABLED` (default on) is the global switch on
   top. For any other account, or with the switch off, `GET /usage/settings`
   answers `enabled: false`, ingest stores nothing and answers
   `enabled: false`, and the app drops its queue and stops collecting,
   native side included, until a later start finds it on. A fresh install
   collects nothing until the server has said yes.
8. **Reading it.** `GET /usage/summary?day=&timezone=` (one local day:
   app opens and screens, nudge counts and response rates, top distractors,
   blocks kept vs moved vs skipped, plans by source, chat, reminders,
   onboarding and permission steps, errors, full timeline) and
   `GET /usage/events?start=&end=&timezone=` (raw, up to 31 days). Either
   accepts the user's session token, which reads only that user, or
   `USAGE_REPORT_TOKEN`, which reads only the `USAGE_REPORT_EMAIL` account
   and can't call anything else. The account always comes from the
   credential, never a parameter. `backend/scripts/usage_summary.py` prints
   a day or a week from a laptop.
9. **The disclosure follows the log.** The distraction guard's prominent
   disclosure (ADR-0034) says what leaves the phone. While the usage log is
   on for the signed-in account it says that the names of apps opened during
   focus blocks, and when, are sent to the user's own server; when it is
   off it keeps ADR-0034's "never leave your phone" wording.

## Alternatives considered

- **A third-party analytics SDK** (Firebase, PostHog, Sentry). Faster to
  wire, but sends the developer's behaviour and package names to another
  company, adds a native SDK, and splits usage from errors. Rejected: the
  ask was explicitly our own backend.
- **Server logs only.** The server sees API calls, not nudges, screens,
  distractions or JS crashes, which happen on the phone.
- **A per-user admin role instead of a report token.** More machinery than
  one owner needs; the token is bound to one account in server config and
  is read-only, so it can't be pointed at anyone else.
- **Strict schemas per event type.** Stronger typing, but every new event
  would need a server deploy before the app could send it. The type list
  plus generic property limits is the middle ground.

## Consequences

- The developer can review a day or a week of real use and every error
  from a laptop, without the phone.
- While the log is on, the server learns which apps the developer opens
  during guarded blocks. That is the point for dogfooding, and is why the
  switch exists: it must be revisited (and likely turned off or made
  opt-in) before other people use the app.
- New event types need adding to `UsageEventType`; unknown types are
  rejected (counted, not fatal).
- `api.js` reports failed calls; the usage log uploads with its own fetch so
  its own failures never loop back into itself.
- Block start/end/skip are inferred on the phone from the plan whenever
  Today is open (each occurrence once), timestamped at the block's own
  start or end, so they appear even if the app was closed at the time.
