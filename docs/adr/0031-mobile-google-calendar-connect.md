# 0031: Connect Google Calendar from the mobile app with a signed OAuth state and PKCE; show today's events on the timeline

- **Status:** Accepted
- **Date:** 2026-11-30
- **Deciders:** Tanmay Hatkar

## Context

Overwatch is becoming a productivity app with a day-planning part: the Today
screen (ADR-0028) lays out the user's timed blocks (ADR-0027). A day is
planned around fixed things — meetings, classes, appointments — that already
live in Google Calendar. Without them the timeline shows free time that isn't.

ADR-0011 added per-user, read-only calendar tokens (`google_calendar_tokens`)
and a browser connect flow. ADR-0024 removed that flow with the web client:
its callback found the user through the web session cookie, and the mobile
app has no cookie — it carries a bearer JWT. The callback is a plain browser
redirect from Google, so it can't carry the bearer header either. Reading
the calendar, the token table, and `POST /calendar/disconnect` survived;
connecting did not. `GET /calendar/week` survived with no caller (ADR-0022).

Also, `GET /calendar/today` used the UTC date and asked the provider for that
UTC day, so for a user in New York every event after 7pm fell on "tomorrow".

## Decision

**The OAuth `state` identifies the user; PKCE binds the flow to the device.**
The app creates a fresh PKCE `code_verifier` (RFC 7636; kept in memory for
this one connect) and calls `POST /calendar/connect/google/start` with its
bearer token and the verifier's S256 `code_challenge`. The server returns `{auth_url}`: Google's consent URL for `calendar.readonly` (offline
access, `prompt=consent`, `login_hint` = the user's email,
`code_challenge_method=S256`) whose `state` is a JWT signed with the session
secret:

- claims `sub` (user id), `aud = overwatch:calendar-connect`, `iat`, `exp`
  (10 minutes, `CALENDAR_CONNECT_STATE_TTL_MINUTES`), and a random `nonce`;
- the audience keeps the two token kinds apart: PyJWT rejects a token with an
  `aud` when the verifier doesn't ask for one, so a state (which travels in
  URLs) can never be used as a session, and a session token is not a state.

The app opens `auth_url` with `WebBrowser.openAuthSessionAsync`, listening for
`overwatch://calendar`. `GET /calendar/connect/google/callback` (the same path
ADR-0011 registered with Google) exchanges and stores nothing: it deep-links
Google's answer back as `overwatch://calendar?code=…&state=…` (or
`?calendar_error=denied|missing_code_or_state`). The app then calls
`POST /calendar/connect/google/complete` with its bearer token and
`{code, state, code_verifier}`. The server checks the state is valid and
names the bearer user, exchanges the code with the verifier (Google refuses
the exchange without the verifier matching the challenge), refuses the grant
if `calendar.readonly` isn't in the granted scopes (Google's granular consent
lets the user untick it), and stores the token with the existing repository.
It answers 204, or 400 with `detail` = `state_invalid`, `scope_denied`,
`exchange_failed`, or `store_failed`.

So a consent URL forwarded to someone else is useless to the sender: the
code lands on the recipient's device, never on the sender's, and finishing
needs both the sender's bearer session and the verifier that only the
sender's app holds.

**Disconnect revokes.** `POST /calendar/disconnect` now also revokes the token
at Google (best-effort; a failure still deletes the row).

**Today's events on the timeline.** `GET /calendar/today` takes `?timezone=`
like the other day-scoped routes. `CalendarService.list_local_day` asks the
provider for the UTC days around the local day and keeps what overlaps local
midnight-to-midnight; all-day events are kept by date. On the Today screen,
timed events interleave with blocks by start time; all-day events sit at the
top of the timeline. They are visibly not the user's plan — blue square
marker, dashed blue card, calendar glyph, no checkbox, no tap action — and
they never drive the Now/Next card, which stays about what the user committed
to. A failed calendar fetch leaves them off silently.

**Settings screen.** The avatar on Today opens Settings: Connect / Disconnect
Google Calendar, and sign out (moved from the avatar's confirm sheet).

**Cut `GET /calendar/week`** and `CalendarService.list_week`; nothing calls them.

A `CalendarConnectionService` owns connect/complete/disconnect and picks the
per-user provider, so the routes no longer reach into the token repository.

## Alternatives considered

- **State cookie, as for sign-in.** The sign-in flow sets the state cookie in
  the system browser from a GET the browser itself opens. Calendar connect
  starts from an authenticated API call, which the browser never makes, so
  the browser would have no cookie naming the user — rejected.
- **Pass the session JWT in the start URL** (`/start?token=…`, opened in the
  browser) — rejected: a 30-day credential in a URL ends up in browser
  history and proxy logs. The state is short-lived and only good for this.
- **Server-side state table** (random state → user id, single use) —
  rejected for now: a migration and cleanup job for something a signed,
  10-minute token covers; the authorization code is single-use at Google
  anyway, so replaying a state alone gets nothing.
- **Exchange the code in the callback** (state alone names the user) —
  rejected: anyone handed a fresh consent URL could grant *their* calendar
  to the URL's account, since nothing tied the browser that consented to
  the app that started. Finishing app-side with PKCE closes that.
- **Native Google Sign-In SDK with server auth code** — rejected: a new
  native dependency and Play-services coupling for one consent screen; the
  system-browser flow already works for sign-in.
- **A separate calendar section or screen** — rejected: ADR-0022 removed the
  calendar grid on purpose. The events matter only as context for planning
  today, so they belong on the same line as the blocks.

## Consequences

### Positive

- Calendar connect works from the Android app again, with no cookie.
- The Today timeline shows the fixed parts of the day next to the plan.
- "Today" for calendar events is the device's day, not UTC's.
- Disconnect actually revokes access at Google.

### Negative

- A second redirect URI (`/calendar/connect/google/callback`) and the Google
  Calendar API must be enabled in GCP (DEPLOYMENT.md §5).
- `expo-crypto` (random bytes and SHA-256 for PKCE) is a new native module,
  so the Android dev/release build must be rebuilt.
- If the app is killed while the browser is open, the verifier is lost and
  the user just taps Connect again.
- In development, a user who hasn't connected still sees the mock provider's
  events on the timeline (unchanged provider selection from ADR-0011).
- `calendar.readonly` is a sensitive scope: public hosting would need Google
  verification (out of scope; private deploy uses test users).
- The morning briefing still uses the non-user default provider (ADR-0011
  follow-up).

## References

- ADR-0011 — per-user Google Calendar OAuth, DB-stored tokens
- ADR-0022 — calendar demoted to background context
- ADR-0024 — mobile-only client (removed the cookie-based connect)
- ADR-0027, ADR-0028 — timed blocks and the Today screen
- `backend/app/services/google_calendar_oauth.py`,
  `backend/app/services/calendar_connection_service.py`,
  `backend/app/routes/calendar.py`
- `mobile/src/lib/googleCalendar.js`, `mobile/src/screens/SettingsScreen.js`,
  `mobile/src/lib/today.js`
- [Google OAuth 2.0 for web server apps — state, offline access](https://developers.google.com/identity/protocols/oauth2/web-server)
- [RFC 7636 — Proof Key for Code Exchange](https://www.rfc-editor.org/rfc/rfc7636)
- [Granular OAuth consent](https://developers.google.com/identity/protocols/oauth2/resources/granular-permissions)
