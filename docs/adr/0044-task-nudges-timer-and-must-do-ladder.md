# 0044: Native task nudges, a live task timer and one starred must-do ladder (Android)

- **Status:** Accepted
- **Date:** 2026-12-21
- **Deciders:** Tanmay Hatkar

## Context

Plans die from neglect, not from being unmade (PRD). On Android the reminder
path had three failures, reproduced before this change:

- A "today" item with no time got no reminder at all: only a stale check.
- The schedule was rebuilt only when the Today screen loaded. Chat changes,
  app start, foreground and the background never re-planned it.
- A recurring routine whose time had passed never reminded again until the
  app was opened.

A reminder that arrives is also not enough. It has to ask for an action
("Start?") that can be answered from the notification. Starting should
visibly begin the work (a timer), and the one thing that matters today
should get louder if it is ignored, without nagging about everything.

## Decision

1. **A native planner and notifier** (`mobile/modules/task-nudges`, Kotlin).
   - A pure `NudgePlanner` turns the open commitments, the clock and a little
     state (fired, deferred, closed, ladder anchors, running timer) into the
     next three days of nudges.
   - `NudgeEngine` sets exact alarms for them (`USE_EXACT_ALARM`), posts
     the notifications and handles their buttons.
   - JS only hands over the commitments, the token and the settings. The app
     sync, the hourly WorkManager refresh, boot and the notification buttons
     all run the same planner.
2. **Every open task gets a when.**
   - A task's own time wins.
   - An untimed task, or one whose time passed before it was saved, gets a
     slot: Morning 9:00, After lunch 14:00 or Evening 19:00, spread across
     the slots. A slot already near a planned nudge counts as used.
   - Missed one-off tasks carry over for three days. Untimed tasks rest after
     a week. Recurring routines repeat at their clock time.
   - A task's own nudge missed because the phone was off or restarting is
     shown once at the next re-plan, up to two hours late and only on its day.
     Not if the task was since closed, put off, or saved after that time. Slot
     nudges and ladder steps are not caught up.
   - A reminder set with Later and missed the same way follows the same rule.
   - Slot nudges have a daily budget of 3. Each task gets one quiet nudge a
     day.
3. **Capture asks when and how long.**
   - The Add sheet defaults to the next slot, with Morning, After lunch,
     Evening, Tomorrow, Pick time and Anytime as choices, plus optional
     length chips.
   - A task chat added with no time (or a time already gone) gets one-tap
     "When?" then "How long?" chips under its receipt.
4. **Actionable nudges.**
   - The buttons are Start, Done and Later.
   - Later opens a second notification with In 1 hr, Tonight and Drop it.
     Android shows at most three buttons, so this is a submenu.
   - Drop it is offered on one-off tasks only, as in the evening reflection:
     dropping a daily or weekly task would end the series, not skip a day.
   - A nudge still showing is taken down when its task is done, dropped,
     deleted or moved in the app, so an old one can't be answered.
   - Done and Drop are written to the server by a queued WorkManager job, so
     they work without opening the app.
   - The app re-plans on start, on foreground, after chat changes the plan,
     after a task is done, dropped, moved or deleted in the app, and hourly
     in the background.
   - A task closed from a nudge stays quiet for the day it was closed (two
     days at most). Only a list the background job fetched after sending the
     write can end that early, when it shows the task open again (the user
     reopened it), so a stale list can't bring its nudges back.
   - A routine with no time that is done in the app stays quiet for that day
     too, unless it is reopened: the server keeps it open and unchanged.
5. **A live timer** (one notification, id 7400001):
   - Start shows a system-drawn countdown when the task has a length (Pause,
     +30 min, Done; "Until 9:48 AM").
   - Otherwise it shows a count-up (Pause, Done).
   - At zero the same notification becomes "Time's up: Done, or more time?"
     (Done, +15, +30) and counts the overtime.
   - A count-up asks "Still on it?" after 90 minutes, once per stretch.
   - The timer starts only from a nudge's Start. It stops on its own Done
     or a nudge's Done / Drop; when the task is done, dropped or deleted in
     the app (Today, the evening reflection, chat, a ring alarm's Done tell
     the native side directly, since a done routine stays open); and when a
     re-plan finds its task no longer open. Editing the task never stops it.
   - While it runs, the timer writes a guarded block that the distraction
     guard merges into its plan (ADR-0034).
   - `timer_started` and `timer_stopped` record planned and actual minutes.
6. **One starred must-do.**
   - `commitments.must_do`; starring one clears the others.
   - Only the must-do escalates, on a ladder whose steps and copy grow
     louder with the Chill, Normal or Unhinged setting (default Normal).
   - Normal and Unhinged end the day with a full-screen last call.
   - Its ladder starts on its first day as a must-do: the day it is starred,
     or its own day when starred for later.
   - Answering any of its nudges resets it (the next day starts over).
   - After two ignored days it asks once, "I'll stop bugging you about this
     one: Keep or Drop?". Keep ends the ladder: the task stays and gets the
     ordinary quiet nudge, the same as leaving the question unanswered, and
     later answers to that nudge don't restart the ladder until the task is
     unstarred (re-starred), done or dropped. Drop removes it; a daily or
     weekly must-do is only offered Keep.
   - There are no streaks and no scores.
7. **Ring escalation (ADR-0021) is for meetings and events only.** Expo
   scheduled reminders and stale checks are replaced by task nudges on
   Android; iOS keeps them.
8. **Telemetry:** `reminder_scheduled` (new), `reminder_delivered` and
   `reminder_response` (now also native), and `timer_started` /
   `timer_stopped` (new), summarised in `reminders`.

## Alternatives considered

- **Keep expo-notifications and add categories:**
  - rejected, because scheduling would still happen only from JS while the
    app runs, so there is no background re-plan;
  - button handling needs the JS runtime;
  - there is no live chronometer.
- **Plan in JS and hand native a list of alarms:**
  - rejected, because the notification buttons and the background worker
    must re-plan without JS (Done at 9:00 must move the 9:00 carry-over
    nudge);
  - two planners would drift.
- **Escalate every task:** rejected. Alert fatigue makes users silence the
  app (research notes for this slice). One must-do keeps the loud channel
  meaningful.
- **Server push (FCM):** rejected for now. It adds a provider and an outage
  mode, and exact local alarms already arrive on time offline.

## Consequences

### Positive

- Untimed and missed items are nudged, and the schedule follows chat and the
  background.
- Most answers take one tap, without opening the app.
- Starting a task is visible (the timer) and protected (the guard block).
- The planner is pure and JVM-tested, including the three regressions.

### Negative

- Android only. iOS keeps the old local reminders.
- **Full-screen alerts:**
  - Android 14+ gates them behind a per-app switch, and Play policy reserves
    them for alarm and calling apps;
  - Settings detects the switch is off and links to it;
  - if Play refuses the permission, the last call falls back to a heads-up
    notification.
- Notification-button writes are eventually consistent: they reach the
  server when the queued job runs (needs network).
- A clock jump or a phone switched off can deliver several alarms at once,
  and a task's own nudge or a Later more than two hours late is not shown.
  Ladder steps more than 30 minutes late are skipped, so Android's
  notification cooldown doesn't mute the last call.

## References

- Emulator proof and reflection: kept with the PR description (screenshots,
  alarm dumps, usage-log rows).
- ADR-0021 (ring escalation), ADR-0034 (distraction guard), ADR-0036 (usage
  log), ADR-0041 (kinds).
- Android: exact alarms, `NotificationManager.canUseFullScreenIntent`,
  notification cooldown (Android 15).
