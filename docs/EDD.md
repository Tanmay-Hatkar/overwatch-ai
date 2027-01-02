# Engineering Design Document — Hyperfocus

**Status:** Living document (filled out as architecture decisions are made)
**Last updated:** 2026-12-17

This document captures HOW Hyperfocus is built — system architecture, data model, layered design, integration patterns, and major engineering decisions.

For the product vision (WHY), see [`PRD.md`](PRD.md).
For individual decisions (WHEN and WHY each choice was made), see [`adr/`](adr/).

---

## 1. System architecture (high level)

```
Mobile app (React Native + Expo)  ↔  FastAPI backend  ↔  Postgres (Supabase, ADR-0038)
   on-device: notifications,              ↓
   ring alarm, widget,             External services:
   focus guard (ADR-0034)
                                   - LLM providers (OpenAI / Groq / Ollama)
                                   - Google Calendar API (read-only, ADR-0031)
```

`mobile/` is the only client (ADR-0024). It authenticates with a bearer
JWT obtained via Google sign-in in the system browser, deep-linked back as
`hyperfocus://auth?token=…`. Reminders are scheduled **on the device**: on
Android by the native task nudges (ADR-0044, §3), which also replace the
stale-plan notification there. The server's only background
job is the StaleCheckScheduler, which records the one-time check-in as a
conversation turn. See `HANDBOOK.md` §3–4 for the component map and a
request walkthrough. A browser build of the same app is deployed by Vercel
as a read-only sample-data preview; it never calls the backend (ADR-0030,
§7).

On first launch on a device (app or preview), Focus shows a short,
skippable walkthrough of its three moments (ADR-0054); a "How it works" button replays it.
Whether it was seen is a device-local flag (SecureStore on Android,
`localStorage` on web) in `mobile/src/onboarding/` (ADR-0032).

The app's screens sit in a bottom tab bar: Focus, where it opens, Today and
Upcoming (`mobile/src/navigation/AppTabs.js`, ADR-0054). Chat is a route
without a tab, opened from Today. Goals, and Reflect with the morning brief and
the evening reflection, are switched off in `mobile/src/lib/features.js`; their
routes don't exist while they are off. Colours, type,
spacing, radii and shadows come only from `mobile/src/theme.js`, which holds
a light and a dark palette (black, orange and white) and follows the
device's light/dark setting: components read colours with `useTheme()` and
build styles with `makeStyles()`. Text is set in Plus Jakarta Sans, loaded in
`App.js` one file per weight; styles pick a weight with `...weight('700')`
rather than `fontWeight`, since Android chooses a custom font's weight by
family name. The shared pieces (button, icon button, header with the account
avatar, bottom sheet, segmented control, progress ring, swipe-to-complete
row, empty state) live in `mobile/src/components/` (ADR-0033).

Upcoming (`UpcomingScreen.js`, ADR-0051) lists the days of last, this or next
week that have something on them. `lib/upcoming.js` decides what is on each day
and `lib/moveDay.js` what moving a task sends, says and undoes; both are pure.
Today and Upcoming load and change commitments through one hook,
`lib/useCommitments.js`, which also re-syncs reminders and the guard plan. Only
today's calendar events are available (`GET /calendar/today`), so other days
show none. "Move it" on Today offers times from `lib/moveTime.js` (+30 min,
Later today, Tomorrow) and shares the move and its Undo with Upcoming (ADR-0053).

Chat can be spoken to and read aloud with the phone's own speech services
(ADR-0039; Android's recognizer may send audio to Google, nothing goes to
the Hyperfocus backend): the
composer's mic uses the system speech recognizer (`expo-speech-recognition`,
wrapped by `mobile/src/lib/useVoiceInput.js`) and sends the transcript as an
ordinary chat message; replies to spoken messages are read with the system
TTS engine (`expo-speech`, `mobile/src/lib/speech.js`) while the header's
speaker toggle is on (`lib/voicePrefs.js`), then the mic listens again.
Nothing about voice reaches the backend except the message text itself.

## 2. Layered architecture

```
UI (React Native screens/components, mobile/)
    ↓ HTTPS + Bearer token
Routes (FastAPI functions)
    ↓
Services (business logic classes)
    ↓
Repositories (data access classes)
    ↓
Database (Postgres; psycopg 3 + one connection pool, app/database.py)
```

**Rules:**
- A layer talks only to the layer directly below.
- No route ever talks to a repository directly — always through a service.
- Each layer is independently testable by mocking the layer below.

## 3. Data model

### Database (ADR-0038)

Postgres on Supabase in production, any Postgres 15+ locally and in CI.
Supabase is used only as the database: no Supabase Auth, SDK or REST API.

- **Schema** lives in `backend/migrations/NNN_*.sql`, applied in order on
  startup by `app/migrations.py`. Each file runs in one transaction, and a
  session advisory lock serializes runners.
- **Types:**
  - ids are `UUID`
  - instants are `TIMESTAMPTZ`; every connection runs in UTC, so a naive
    datetime written to one is read as UTC
  - calendar days are `DATE`
  - flags are `BOOLEAN`
  - usage-event properties are `JSONB`
- **Ownership:** every user-owned table has `user_id UUID NOT NULL` with a
  foreign key to `users` (`ON DELETE CASCADE`), and every query also filters
  by it (ADR-0013).
- **`conversation_turns.seq`** is an identity column that orders chat
  history (two turns can share a timestamp).
- **Row level security** is on for every table, with no policies (migration
  017), so Supabase's public API roles read nothing. The app connects as the
  owning role, which bypasses it. A new table must enable RLS in the same
  migration that creates it.
- **Connections:** `app/database.py` owns one `psycopg_pool.ConnectionPool`
  (`DATABASE_URL`, `DATABASE_POOL_*`). Routes take a connection per request
  via `Depends(get_db)`; background work and scripts use
  `with database.connection()`. Repositories take a connection and own all
  SQL; they commit their own writes and roll back before re-raising a
  failed one.

_The rest of this section is to be filled in._

Primary entity: **Commitment**. Schema to be designed.

Other entities likely:
- `User` (single-user for v1, but the model leaves room)
- `ExternalEvent` (cached Google Calendar events)
- `Reflection` (evening review records)

### Commitment timed blocks (ADR-0027)

A commitment with a `due_at` can also be a **timed block**:

- `duration_minutes` — how long the block runs from `due_at`, whole minutes
  in 1..1440. `NULL` = no length (a plain reminder or todo). Needs a start:
  the chat and parser pipelines drop a length that has no `due_at`.
- `focus` — whether the block is guarded against distractions while it
  runs. Defaults to false; only an explicit ask turns it on.

### Commitment kinds (ADR-0041)

- `kind` — `todo | meeting | event | reminder | focus | routine | follow_up |
  alarm` (the last two added by migrations 020 and 021, ADR-0049 and ADR-0050),
  `NOT NULL`
  default `todo` (migration 018 back-filled: focus → focus, a length →
  event, else todo). `services/commitment_kinds.py` holds the rules that
  `CommitmentService` applies on create and on a kind change: a timed
  meeting/event/focus block with no length gets
  `KIND_{MEETING,EVENT,FOCUS}_DEFAULT_MINUTES`; meetings, events,
  reminders, follow-ups and alarms are never guarded; a timed focus block always is. A create with
  no kind infers one. Chat (`kind` in the intent JSON), the planner
  (`item_kind` per block) and the edit sheet set it; mobile shows it via
  `lib/kinds.js`.

`PATCH /commitments/{id}` treats an omitted `duration_minutes` as "leave
unchanged" and an explicit `null` as "clear it" (`CommitmentService` checks
`model_fields_set`; `CommitmentRepository.set_duration_minutes` does the
clear). An explicit `"due_at": null` clears the start and, because a block
needs a start, also clears `duration_minutes` and sets `focus` false. The chat
and parser prompts emit `duration_minutes` and `focus` as structured JSON
fields, and `services/timed_block_fields.py` validates them without failing
the capture.

### Day tasks and follow-ups (ADR-0049)

A task can belong to a day without having a time, and can repeat every N days:

- `due_on` — a local calendar day (`DATE`), for a task with no clock time. A
  commitment has `due_at` or `due_on`, never both (a CHECK; setting one clears
  the other). **Nothing buzzes for a `due_on` task**: everything that schedules
  works from `due_at`, the Android nudge planner leaves out tasks with a
  `due_on` (`TaskItem.isDayTask`), and the stale-plan check-in (server and
  phone) skips it. In chat, naming only a new day keeps an item's time; the
  LLM's `clear_time` flag removes it from a follow-up or every-N-days item.
- `recurrence = 'every_n_days'` with `repeat_every_days` (2..60). Finishing one
  moves the same row to N days after the user's local day it was done, at the
  same local time if it has one. Daily and weekly items keep their rhythm.
- `times_done` — how often a repeating item has been finished.
- `last_done_on` — the user's local day a repeating item was last finished.
  Done sets it, Undo puts it back (an explicit `null` clears it), and the
  evening reflection counts the item as done only on that day (ADR-0052).

A `PATCH` with `status: done` may carry `occurrence_due_at`, the `due_at` of the
occurrence being finished. The server ignores it when a repeating item is
already due later, so a Done the phone's queue sends again after a lost reply
doesn't skip a day (ADR-0052). `NudgeSyncWorker` always sends it for a timed
task.

A `follow_up` or every-N-days item with no time always gets a day: one
interval from today for a repeating follow-up, else today; clearing its time
keeps the day it was on. "Today" comes from the client's timezone
(`?timezone=` on `POST`/`PATCH /commitments`, the body's `timezone` in chat).

`services/follow_up_rules.py` holds the pure rules, including the two
questions: the counted day is a Sunday, and the `FOLLOW_UP_ASK_AFTER`-th
(3rd) one was finished. They come back once, as `follow_up_questions` on the
commitment in the response that added or finished it (and as `follow_ups` on
`POST /chat`, whose reply ends with the first one). Each answer carries the
PATCH body it stands for; `components/FollowUpQuestion.js` sends it if the
user picks it. They aren't stored: unanswered, nothing changes.

"Acme replied" ends the series through `close_commitment` (`abandoned`), with
the usual Undo. The day planner never schedules a day task.

### Alarms (ADR-0050)

A commitment of kind `alarm` rings at `due_at`. A check constraint requires
the time; without one `CommitmentService` saves a reminder. It has no length,
guard, lead time, phrase or star, and the stale check skips it.
`services/alarm_rules.py` holds the pure rules: `next_ring` (a time already
past when the user asked becomes the next such time), `ring_after_done` (a
finished daily or weekly alarm moves to its next time, and one already set for
a later day stays) and `alarm_confirmation`, the
"Alarm set for 8:00 AM tomorrow." that `ChatService` puts in the reply. An
alarm with no time becomes a `clarify` question. While
`settings.alarms_enabled` is off, the default (ADR-0054), chat saves what the
LLM marks as an alarm as a reminder at the time `next_ring` gives, and
`reminder_confirmation` writes the reply; changing an alarm saved before works
as it did. The day planner sees an alarm
as a reminder. The app's edit sheet offers the kind only for an item that is
already an alarm.

### Reminder phrase

`reminder_phrase` is a sentence written for the time the commitment had when
it was written. `CommitmentService.update` clears it when `due_at` changes and
the update brings no new phrase (ADR-0045). A recurring commitment moved by
whole periods (roll-forward, Undo) keeps its clock time and weekday, and so
its phrase.

### Today's must-do (ADR-0044)

- `must_do` — `BOOLEAN NOT NULL DEFAULT FALSE` (migration 019). At most one
  per user is meant to be set: `CommitmentService` calls
  `CommitmentRepository.clear_must_do(user_id, except_id)` whenever a create
  or `PATCH` sets it. Only the must-do gets the escalating ladder on
  Android; the edit sheet's "Today's must-do" card sets it.

### Goal (weekly rate goal, ADR-0026)

The PRD §4.4 shape of a commitment: "do X, N times, this week".

- `goals` — `id, user_id, text, target_count, status (active|archived),
  decision (keep_going|call_it_good|NULL), decision_week (Monday, user-local),
  created_at, updated_at`
- `goal_logs` — `id, goal_id, user_id, amount, logged_at (UTC)`

Progress is computed on read, never stored: the sum of `goal_logs.amount`
inside the user's current week, [Monday 00:00, next Monday 00:00) in their
timezone. The API returns it with `done_this_week`, `remaining`,
`days_left` and a `state` of `in_progress | check_in | met | settled`.

`GoalRepository` (SQL only) → `GoalService` (week arithmetic, state) →
`routes/goals.py`. `ChatService` takes an optional `GoalService` for the
`add_goal` / `log_goal` intents.

Chat can also end commitments (ADR-0043): the `close_commitment` intent
takes one or more ids from the "Editable commitments" prompt block (which
names each non-todo kind) and a `close_action` of `done | abandoned |
deleted`. Done and abandoned go through `CommitmentService.update` (recurring
items roll forward); deleted goes through `CommitmentService.delete`. Only
open, user-owned ids apply, capped at `chat_max_close_targets` per message.
While a day plan is pending, a drop or delete aimed at one of its task
blocks (or at nothing on the list) becomes `plan_day` instead. The response
carries `closed` and `close_action`; the mobile receipt (`closeReceipt` in
`lib/chatReceipts.js`) offers Undo for done/abandoned, which reopens each at
its old time or day (and puts back `times_done` and `last_done_on` if it
repeats), and none for a delete.

### Focus rules (ADR-0029)

What phone and browser clients need to guard a focus block. Detection runs
on the device. The server stores only the user's target list and the outcomes.

- `distraction_targets` — `id, user_id, kind (android_package|web_domain),
  value, created_at`, unique per `(user_id, kind, value)`. A `web_domain` is
  a bare, lowercased host with a leading `www.` dropped, never a URL. It
  covers its subdomains. An `android_package` is an exact app id.
- `focus_events` — `id, user_id, commitment_id, outcome
  (went_back|moved|snoozed|dismissed), occurred_at (UTC), created_at`.
  There is no column for the app, site, or URL that triggered the nudge.
  Deleting a commitment deletes its events.

`services/focus_rules.py` holds the pure, deterministic rules (no I/O, no
clock, no LLM). `guarded_blocks_for_day` returns the open `focus` blocks
with a `due_at` and a `duration_minutes` that overlap the user's local day.
Daily and weekly blocks are projected onto the day at their usual local
time (an every-N-days one counts only on its set date), and a block that started yesterday and runs past midnight is
included. `is_distracting(kind, observed, at, plan)` is true only while a
guarded block runs (`[start, end)`) and a target covers the observation.

`FocusRepository` (SQL only) + `CommitmentRepository` → `FocusService`
(cap, duplicate check, today's plan, event ownership) → `routes/focus.py`.

### Android distraction guard (ADR-0034)

`mobile/modules/focus-guard` (Kotlin Expo module) is the phone side of the
focus rules. The focus API never learns which apps the user opens; only the
private usage log does, while it is switched on (ADR-0036).

- `FocusGuardService` — an AccessibilityService subscribed only to
  `TYPE_WINDOW_STATE_CHANGED`, `canRetrieveWindowContent=false`. It reads
  only the foreground package name and its only action is opening
  `NudgeActivity`. For a planned block it shows the task and when it ends, not
  its `reminder_phrase` (ADR-0046), with Move it; for a running session, "You
  said:", the words typed and the minutes left (ADR-0054). It is drawn in the app's light or dark colours
  (`res/values*/colors.xml`, copied from `theme.js`).
- `FocusRules.kt` — a pure port of `focus_rules.py` for `android_package`
  targets: distracting iff the package is a target and now is inside a
  guarded block `[start, end)`. JVM tests mirror the Python tables. A running
  session wins over a planned block, and a task whose session ended stops
  being guarded by its planned block too, as does one whose session is paused,
  until it resumes. Blocks that begin after that, such as a routine's next day,
  stay guarded (ADR-0054).
- `SessionLog` — the session's drifts (popups that appeared) and returns (Go
  back chosen), counted where they happen and kept on the phone.
- `NudgePolicy.kt` — pure quiet windows (debounce, re-arm, one
  5-minute snooze, silence after *Move it*), keyed per block occurrence.
- `NudgeLaunchTracker.kt` (pure, ADR-0047) — a popup is recorded as shown,
  and its quiet time starts, only when `NudgeActivity` resumes. One that
  hasn't after 3 seconds, or when Hyperfocus itself comes to the front, was
  blocked by the phone: `popupBlockedAt` is stored until a popup appears
  again, and the late screen closes itself.
- `getServiceStatus` tells the switch in Accessibility (`enabled`) from
  Android really running the service (`running`). `lib/useGuardService.js`
  turns these into off / starting / running / stopped / blocked, with a
  10-second wait before "stopped", for the Today card and the guard screen.
- `PhoneSettings.kt` and `lib/phoneSettings.js` (ADR-0048) — the settings to
  change when a popup was blocked, the guard stopped or its switch is refused,
  with a button to each page (`PhoneHelp.js`). The same steps on every Android
  phone; one table adds names and steps known for a maker. The notification
  step names what Android reports as off, silent or hidden on the lock screen
  (`notificationLimits` in `modules/task-nudges`).
- `FocusGuardStore` — the cached plan (set by
  `mobile/src/lib/focusGuard.js`; cleared on sign-out, and a sync still
  in flight at that moment is dropped): today from `GET /focus/today` plus
  the next seven days, worked out from `GET /commitments` by
  `lib/guardDays.js` so the popup works on days the app isn't opened
  (ADR-0046, which lists when it is synced). It also holds the consent flag
  and the queue of answered nudges. JS drains the queue and posts
  outcome-only `POST /focus/events`, with an offline outbox.
- Screens: `FocusDisclosureScreen` (standalone prominent disclosure and
  affirmative consent, versioned) gates enabling the service;
  `FocusGuardScreen` picks distracting apps (`POST/DELETE /focus/targets`
  with `kind=android_package`). Both are hidden routes of the bottom
  tab navigator (no tab, bar hidden while open), opened from the shield
  icon in Today's header, from `GuardStatusCard` or from the line on Focus that
  says the popup isn't on; back returns to where they were opened.
- `GuardStatusCard` (Today, Android only) lists what still stops the popup
  (`lib/guardReadiness.js`: consent, chosen apps, accessibility service),
  one action at a time, including Android's "Allow restricted settings"
  steps for sideloaded builds. It says "Guard ready" only while the service
  is running and the latest popup appeared; otherwise it says the guard has
  stopped or the phone blocked the popup, and what to do (ADR-0047). It
  offers a seven-app starting list, saved through `POST /focus/targets`, and
  shrinks to one row once ready, saying when the popup is active
  today or that no focus block is left. "Test the guard" adds a block to the
  cached plan on the phone only, until the test popup is answered or 3 minutes pass; its answers go to neither
  `/focus/events` nor the usage log.
- Usage log (ADR-0036): while JS has switched it on
  (`setUsageLogEnabled`), the service and nudge also queue
  `distraction_detected`, `nudge_shown`, `nudge_blocked` and
  `nudge_response` (with the package and time to respond) in
  `FocusGuardStore`; `UsageEvents.kt` builds the entries (pure,
  JVM-tested) and JS drains them (`drainUsageEvents`).

### Task nudges and the task timer (ADR-0044, Android)

`mobile/modules/task-nudges` (Kotlin Expo module) plans and posts task
reminders natively, so they arrive and can be answered without the app.

- `NudgePlanner` (pure, JVM-tested): open commitments + now + settings +
  state → the next 3 days of `PlannedNudge`s. Own time first; untimed or
  saved-too-late tasks get a slot (Morning 9:00, After lunch 14:00, Evening
  19:00, least-used first, a slot near a planned nudge counts as used, daily
  budget 3, which nudges already sent use up even once answered); carried-over one-offs for 3 days; untimed rest after 7 days;
  Later replaces the nudge it answers until the task's time is changed (a
  routine's own nudge after that instant stays); a task's own nudge or a Later missed
  in the last 2 hours is planned at its past time, so it goes off at once; a nudge
  at a chosen time is keyed by that instant, so a moved task is nudged again;
  closed or running tasks are skipped. The
  newest open `must_do` gets the ladder (`LadderSteps`, per intensity) from
  its anchor (the day first seen, or the day after an answer; never before
  its current due day, applied at plan time), unless its own time is after
  23:00, too late for any step: then it gets the ordinary nudge at that time.
  After 2 ignored days comes a single "stop?" ask, then a quiet
  nudge. Keep on the ask ends the ladder (a `keptMustDos` marker, cleared once it's no longer the open must-do or
  is closed, so later answers don't re-arm it); Drop closes the task (one-offs only).
- `NudgeEngine`: `replan` (stops a timer whose task is no longer open in
  the list; load + prune state, plan, `NudgeScheduler` reconciles
  alarms: alarm-clock alarms for times the user chose, which Android never
  holds back, and exact ones for the rest (ADR-0047); logs `reminder_scheduled`; a notification-closed task's `closedOn`
  entry lasts up to 2 days, dropped early only when the worker's list,
  fetched after the write was sent, shows a one-off open again, or by
  `taskReopened`), `storeAndReplan` (stores a fetched list; dropped if the
  user signed out since it was requested, or if a list whose fetch started
  later was already stored: `FetchOrder` numbers the app's and the worker's
  fetches; takes down showing nudges of tasks the list closed or moved),
  `restoreTimer` (silently puts back a swiped-away timer
  notification, on app foreground, each worker run and each start of the
  app's process, via `TaskNudgesPackage`), `taskReopened` (JS `reopenTask`
  bridge: withdraws a queued Done / Drop and clears `closedOn`),
  `taskClosed` (JS `stopTimer` bridge and notification Done / Drop: stops
  that task's timer, takes down its nudge and forgets its Later and Keep, and writes `closedOn`,
  from the app only for a done routine with no time; an
  edit never stops a timer),
  `onAlarm` (post,
  log `reminder_delivered`; ladder steps over 30 min late are skipped; a
  key is delivered once, so an alarm a re-plan re-armed, or a kept
  must-do's ladder step or stop question, is dropped unseen),
  `onAction` (Start / Done / Later → In 1 hr | Tonight | Drop / Keep /
  timer buttons; logs `reminder_response`).
- `NudgeNotifier`: channels `task_nudges`, `task_nudges_urgent` (full-screen
  last call, `NudgeAlertActivity`), `task_timer_live`; one notification per
  task, one for the timer. The timer is public on the lock screen and asks to
  be a Live Update (ADR-0045): on Android 16+ it is also a status bar chip
  with the running clock; older versions show an ordinary ongoing
  notification. An extra is meant to keep it on MIUI's lock screen (ADR-0047;
  not yet confirmed on a phone).
- `NudgeCopy`: a timed nudge's body states the task's current time range from
  `due_at` + `duration_minutes`, never the stored `reminder_phrase`; an
  untimed task uses its phrase unless it names a clock time. Clock times
  follow the phone's 12/24-hour setting, as `clockTime` does in the app
  (`lib/phoneClock.js`).
- `TaskTimer` (pure): the focus session (ADR-0054), started on the Focus tab
  (`startSession`) or by a nudge's Start. Countdown with planned length or
  count-up; pause, +15 min, time-up and "Still on it?" alarms. Only the
  planned length plus added time counts, never overtime. It is taken as
  forgotten 30 minutes past its end, or 3 hours after the last answer on a
  count-up (`NudgeConstants`): an alarm, or whatever runs first after a
  restart, then stops it, counts only the length asked for (or up to that
  answer), and asks quietly. While running it writes a
  guarded block to `hyperfocus_task_timer` prefs, which `FocusGuardStore`
  merges into the focus plan; while paused, its task's id and when it was paused instead. The same file lists tasks closed on a
  notification, whose cached blocks the guard then skips, so the popup stops
  without the app running (ADR-0045). `timer_started` / `timer_stopped` carry
  planned and actual minutes.
- `EndedSession` / `SessionCopy` (pure): the stopped session waiting for "Did
  you do it?", and its one line. Yes closes the task through the same queued
  write as Done; Not yet and Stop leave it open. Both settle the day the
  session last ran, so a late one leaves today's occurrence on the phone alone. "No drifts" is claimed only
  when the popup was working at the start and at the end. JS reads it all with
  `getSession` (`lib/focusSession.js`, `lib/useFocusSession.js`).
- `NudgeSyncWorker` (WorkManager): hourly fetch of
  `GET /commitments?status_filter=open` + replan, and a one-off flush of
  queued `PATCH` status changes from notification buttons. Runs hold the
  `StatusFlush` lock, so a queued write is not sent by two at once. Token and API
  base live in `noBackupFilesDir` (`NudgeConfigStore`). Boot, app update and
  clock/time-zone changes re-plan.
- JS: `lib/taskNudges.js` (sync, refresh on start/foreground/chat change
  and after a task is closed, moved or deleted on Today, Reflection or a
  ring alarm,
  intensity, full-screen permission check, drains native usage events),
  `lib/taskNudgesConfig.js` (token hand-off from `lib/auth.js`). On Android
  `syncCommitmentReminders` hands off to it instead of expo-notifications;
  ring escalation (ADR-0021) is limited to meetings and events, and never
  scheduled for a time already gone.

### Alarms on Android (ADR-0050)

`NudgeEngine.replan` leaves alarms out of the nudge plan and hands them to the
ring-alarm module (`AlarmBridge` → `AlarmClock.sync`), so whatever re-plans
nudges also sets alarms: a new list, the hourly refresh, a restart, an app
update, a clock change. `lib/alarms.js` hands over the `alarms` of a chat
response at once (`TaskNudges.upsert`), and `components/AlarmNotice.js` says
what Android withholds (not shown while `FEATURES.alarms` is off, ADR-0054).

- `AlarmPlan` (pure): the next ring, snooze, and what is remembered per alarm.
- `AlarmClock`: `setAlarmClock`, Stop, Snooze, giving up after 10 minutes. A
  fire for a time no longer set is dropped.
- `AlarmService`: foreground service (`systemExempted`), alarm sound and
  vibration. `AlarmServiceEnd` (pure) ends it only once every start was
  handled; Android crashes the app otherwise.
- `AlarmActivity`: the full-screen alarm over the lock screen. It makes the
  sound, with the same 10-minute limit, if Android refuses the service.
- `AlarmStore`: device-protected storage, so `AlarmBootReceiver` can set the
  alarms on `LOCKED_BOOT_COMPLETED`, before the first unlock. It holds an
  alarm's id, time, repeat and title, what the server hasn't been told, and
  for ten minutes which time an alarm rang for, so reopening it stays quiet.
- What happened is stored there and announced by an in-app broadcast;
  `AlarmBridge` queues Done (Stop or missed) for the server and logs `reminder_delivered` /
  `reminder_response` with kind `alarm`.

### Private usage log (ADR-0036)

The app's own record of how the developer uses it and what goes wrong, for
a daily/weekly review. Our backend only; no third-party analytics.

- `usage_events` — `id, user_id, client_event_id, type, occurred_at (UTC),
  properties (flat JSON), received_at`, unique per `(user_id,
  client_event_id)` so retried uploads are ignored. Indexed by
  `(user_id, occurred_at)`.
- Event types (`UsageEventType` in `models/usage.py`): `app_opened`,
  `app_backgrounded`, `screen_viewed`, `block_started|ended|completed|moved|
  skipped|edited`, `distraction_detected`, `nudge_shown`, `nudge_blocked`, `nudge_response`,
  `plan_created|changed|deleted`, `chat_message_sent` (with `via`
  typed|voice|chip and `read_aloud`, ADR-0039),
  `day_plan_proposed|confirmed` (ADR-0040), `reminder_scheduled`,
  `reminder_delivered`, `reminder_response`, `timer_started`,
  `timer_stopped` (ADR-0044), `onboarding_step`, `permission_result`,
  `client_error`, `api_error`, `native_error`.
- Properties are short scalars; keys that would carry chat or plan text are
  rejected; only error events may carry a long `message`/`stack`.
- Collection is owner-only: only the `USAGE_REPORT_EMAIL` account is
  logged (unset = nobody), and only while `USAGE_LOG_ENABLED` is on. Any
  other account gets `enabled: false` and its uploads store nothing.
- `UsageRepository` (SQL) → `UsageService` (per-event validation, the
  owner check and `USAGE_LOG_ENABLED` switch, local-day ranges) + pure
  `usage_summary.summarize_day` → `routes/usage.py`. `UsageReportAuth`
  resolves `USAGE_REPORT_TOKEN` to the one `USAGE_REPORT_EMAIL` account.
- Mobile: `lib/usageLog.js` (queue, batching, error handlers, session),
  `lib/usageStore.js` (JSON file via `expo-file-system`, localStorage on
  web), `lib/usageEvents.js` (pure: block phases, edit diffs). Screens and
  `api.js` call `track*`; `App.js` logs screen views from navigation state.
- `backend/scripts/usage_summary.py` prints a day (or `--days 7`) from a
  laptop; `--json` and `--raw` for the full data.

### Day planner (ADR-0040, ADR-0042)

Chat can plan one day: the rest of today, or any day ahead the user names.
Nothing new is stored: a plan is a proposal until it is locked in, and then
it is ordinary commitments.

- The intent call (`prompts/chat.py`) classifies `plan_day` (plan a day, a
  brain-dump of a day's tasks, a confirmation like "yes, for tomorrow", or a
  change to the pending plan) with `plan_date`, and `confirm_plan` (accept
  it). `services/date_resolution.plan_target_date` settles the day in the
  user's timezone: a clause asking to plan today or tomorrow ("plan my
  tomorrow day") wins even over a disagreeing `plan_date`; else a pending
  plan's day, unless "plan" is followed by a day ("plan Saturday"); else
  `plan_date` (a past-year date rolls forward), else the pending plan's
  day, else today
  — or tomorrow from `DAY_PLAN_EVENING_HOUR`. A past day or one beyond
  `DAY_PLAN_MAX_DAYS_AHEAD` gets a one-line "can't plan that day" reply.
  For `plan_day`, `DayPlanService.propose` makes
  a dedicated call (`prompts/day_plan.py`, `DAY_PLAN_MAX_TOKENS` budget via
  `call_llm(max_tokens=...)`) that returns task and break blocks and a
  spoken-friendly reply that names the day (the server prefixes "This is
  for tomorrow." when it doesn't).
- `PlanBlock` (`models/day_plan.py`): `text, start (aware), duration_minutes,
  kind (task|break|fixed), focus, commitment_id, reminder_phrase,
  item_kind` (ADR-0041), `stated`. The server adds calendar events and open timed
  commitments of the target day as `fixed` blocks (only if not over); the
  LLM may add `fixed` blocks only for times the user stated (a shift), and
  one starting with a server fixed block is dropped. A draft's `end`
  ("HH:MM") sets its length when given (an end at or before the start is
  12 hours on: "6am to 1:40" runs to 13:40). Today, a task or break
  before now (rounded up to 5 minutes) is dropped; a later day starts at
  `DAY_PLAN_WAKE_HOUR` by prompt, and the server only drops blocks off that
  day.
- The client keeps the latest proposal on its chat turn and sends it back as
  `ChatRequest.pending_plan`; `ChatResponse.plan` carries a proposal and
  `ChatResponse.locked_in` what a chat `confirm_plan` saved.
- `DayPlanService.lock_in` saves each task block through `CommitmentService`
  (a new commitment, or a time for the existing unscheduled one-off todo
  named by `commitment_id`) and each fixed block the user stated
  (`PlanBlock.stated`, set only on the planner's own fixed blocks) as a new
  commitment of its `item_kind` (`event` when none); breaks and fixed blocks
  from the calendar or existing commitments are never saved, a block
  already over is skipped, one running is saved from now. The whole lock-in
  is one transaction (`CommitmentService.atomic()`), and a new task is skipped
  when an open commitment with the same text starts inside the block's
  planned window, so a retry never saves a block twice. `PlanLockResult`
  lists `created` and `scheduled`; Undo deletes the first and clears
  `due_at` on the second (a 404 on either counts as already undone).
- Layers: `DayPlanService` (commitments + calendar) → `ChatService`
  (intents, conversation) → `routes/chat.py`. Mobile: `lib/dayPlan.js`
  (pure), `components/PlanCard.js`, `ChatScreen` (pending plan, lock-in,
  receipt in `lib/chatReceipts.js`).

## 4. API design

_To be filled during slice 1 (Todos), then expanded per slice._

Conventions:
- RESTful endpoints
- Plural resource names (`/todos`, `/commitments`, `/events`)
- Standard HTTP status codes (200/201/204/400/404/409/503)
- JSON request/response bodies via Pydantic models
- Versioning: prefix `/v1/` once the first external user appears (not before)

Chat (ADR-0008, day planner ADR-0040):

| Method | Path | Purpose |
|---|---|---|
| POST | `/chat` | `{message, history, timezone, pending_plan?}` → `{reply, intent, commitment, follow_ups, alarms, goal, plan, locked_in, clarify_kind, clarify_options}` |
| POST | `/chat/plan/lock` | `{blocks, timezone}` → `{reply, created, scheduled, skipped}`; saves the plan's task blocks, no LLM call |
| GET | `/chat/history` | recent conversation turns |
| DELETE | `/chat/history` | clear the conversation |

Goals (ADR-0026), all taking `?timezone=<IANA name>`:

| Method | Path | Purpose |
|---|---|---|
| GET | `/goals` | active goals + this week's progress |
| POST | `/goals` | create `{text, target_count}` |
| PATCH | `/goals/{id}` | rename / re-target / archive |
| DELETE | `/goals/{id}` | delete goal and logs |
| POST | `/goals/{id}/log` | add progress `{amount=1}` |
| DELETE | `/goals/{id}/log` | undo this week's latest log |
| POST | `/goals/{id}/week-decision` | `{decision: keep_going \| call_it_good \| null}` |

Focus rules (ADR-0029):

| Method | Path | Purpose |
|---|---|---|
| GET | `/focus/today?timezone=` | `{day, timezone, generated_at, blocks: [{id, text, reminder_phrase, start, end}], targets}` |
| GET | `/focus/targets` | the user's distraction targets |
| POST | `/focus/targets` | add `{kind, value}` (409 duplicate or over the cap) |
| DELETE | `/focus/targets/{id}` | remove a target |
| POST | `/focus/events` | `{block_id, outcome, occurred_at}`, nothing else (extra fields → 422) |

Usage log (ADR-0036). "Reader" = the user's session token, or
`USAGE_REPORT_TOKEN` for the `USAGE_REPORT_EMAIL` account only:

| Method | Path | Purpose |
|---|---|---|
| GET | `/usage/settings` | `{enabled}` — should the app collect; true only for the owner account (session) |
| POST | `/usage/events` | up to 200 `{id, type, occurred_at, properties}` → `{accepted, duplicates, rejected, enabled}` (session) |
| GET | `/usage/summary?day=&timezone=` | one local day aggregated, incl. `errors` and `timeline` (reader) |
| GET | `/usage/events?start=&end=&timezone=` | raw events, ≤31 days (reader) |

## 5. LLM strategy

Provider fallback chain: **OpenAI → Groq → Ollama**

_Details to be filled in slice 4 (first LLM-touching slice)._

Considerations to address there:
- Where prompts live in the codebase
- Token budgets per call type
- Cost tracking / logging
- Privacy boundary (which prompts can leave the machine)

## 6. External integrations

### Google Calendar

_To be filled in slice 2 (first integration slice)._

Read-only (`calendar.readonly`). Connected from the mobile app's Settings
screen (ADR-0031), bound to the device with PKCE (S256): the app keeps a
fresh `code_verifier` and sends its `code_challenge` to
`POST /calendar/connect/google/start` (bearer), which returns Google's
consent URL with that challenge and a signed `state` — a 10-minute JWT
naming the user, under its own audience so it can't double as a session
token. The app opens it in the system browser;
`GET /calendar/connect/google/callback` only deep-links the code and state
back to `hyperfocus://calendar?code=…&state=…` (or `?calendar_error=<code>`).
The app finishes with `POST /calendar/connect/google/complete` (bearer,
`{code, state, code_verifier}`): the state must name the bearer user, the
code is exchanged with the verifier, and the per-user token is stored in
`google_calendar_tokens` (ADR-0011).
`POST /calendar/disconnect` revokes the token at Google and deletes the row.

`GET /calendar/today?timezone=` returns the events on the user's local day
(`CalendarConnectionService` picks the provider; `CalendarService.list_local_day`
filters to local midnight-to-midnight, all-day events by date). The Today
screen interleaves timed events with blocks on its timeline, styled apart
(blue, dashed, no checkbox) and kept out of the Now/Next card. Provider pattern (`CalendarProvider` abstract base) so additional providers (Outlook, Apple) can be added later without touching core logic.

## 7. Deployment

Backend on Railway; the database is Postgres on Supabase, reached through
Supabase's session pooler as the app's own login role (ADR-0038, see
`DEPLOYMENT.md`). The mobile
app is built with Expo (`expo run:android` / EAS) and points at the backend
via `expo.extra.apiBaseUrl` in `mobile/app.json`.

The same app is also exported as a static web site
(`npm run build:web` → `mobile/dist/`) and deployed by Vercel, with the
project's Root Directory set to `mobile` and the build configured in
`mobile/vercel.json`. Every PR gets a preview URL. The web build is a read-only
preview (ADR-0030): its login screen offers "Explore the preview", and while
that runs `apiFetch` answers from an in-memory `PreviewBackend`
(`mobile/src/preview/`) instead of the network. It never signs in or reaches
the backend.

## 8. Logging & observability

_To be filled in slice 1 — conventions established with the first feature._

Likely: structured logging via Python's `logging` module with JSON formatter. Standard fields: timestamp, level, request_id, action, latency_ms.

What happens on the phone (screens, nudges, JS exceptions, failed API calls,
native module failures) is recorded by the private usage log (ADR-0036,
§3) and read with `GET /usage/summary` or `backend/scripts/usage_summary.py`.

## 9. Testing strategy

_To be filled in slice 1 — conventions established with the first feature._

Targets:
- ≥80% line coverage on backend
- Unit tests at function / class level (mock all external dependencies)
- Integration tests at route level, against a real Postgres test database
  (`TEST_DATABASE_URL`; a `postgres:17` service container in CI). The schema
  is built once per run from the real migrations and every table is
  truncated before each test (ADR-0038, `backend/tests/pg.py`)
- Mobile: Jest + React Native Testing Library; the focus guard's pure
  Kotlin (rules, nudge policy and content, plan codec, usage-log entries)
  runs as JUnit on a plain JVM via
  `mobile/modules/focus-guard/scripts/test-jvm.sh`, and the task nudges'
  via `mobile/modules/task-nudges/scripts/test-jvm.sh` (CI job *Focus guard
  Kotlin tests*)
- Manual end-to-end verification before marking a slice "done"
