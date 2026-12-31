# 0050: An alarm asked for rings at its time

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Tanmay Hatkar

## Context

From real use: "I asked it to set an alarm for 8:00 am, at 8:00 am I was
expecting it to buzz but it asked me that should I start?" Chat answered
"Alarm set for 8:00 AM" but saved an ordinary reminder, which became a task
nudge (ADR-0044). The app could ring, but only for a meeting or event ignored
for ten minutes (ADR-0019), and only once Today had been opened.

## Decision

1. **A new `kind`, `alarm`, is the mark.** The LLM sets it only when the user
   asks for an alarm or to be woken; the server never matches words. "Remind me
   at 3" stays a reminder. An alarm always has a time (a database check), and
   never a length, guard, lead time, phrase or star. Chat asks for a missing
   time. A time already past when the user asked means the next such time;
   sending an alarm the time it already has moves nothing, and Undo of a Done
   puts back the time it had.
2. **The server writes "Alarm set for ..." from the saved alarm**, not the LLM,
   so the words are only said when they are true and name the time saved.
3. **The phone rings from `AlarmManager.setAlarmClock`**, in the ring-alarm
   module. A foreground service plays the phone's alarm sound on the alarm
   stream and vibrates until Stop, Snooze (10 minutes) or ten minutes without
   an answer, which leaves a "Missed alarm" notification. The full-screen
   alarm opens over the lock screen; on an unlocked phone Android shows a
   heads-up notification with the same buttons. The service's type is
   `systemExempted`, the one Android gives apps with the exact-alarm permission
   for carrying on an alarm. If Android refuses the service, the full-screen
   alarm makes the sound and gives up after the same ten minutes.
4. **The task-nudges module sets it**, on every list of commitments it gets
   (app, hourly refresh, restart, app update), and leaves alarms out of its own
   plan. The chat response carries the alarms it saved (`alarms`), and the app
   sets those at once, without fetching the list. One whose time passed on the
   way, by less than ten minutes, rings at once, unless the phone already rang
   for that time (it was stopped, then reopened).
5. **Daily and weekly alarms work out their next ring on the phone.** Stop is
   queued to the server as Done, which rolls the alarm forward (ADR-0015), but
   the next ring doesn't wait for it. The Done names the ring it finished
   (ADR-0052), so one sent again after a lost reply skips no day.
6. **An alarm rings after a restart even if nobody unlocks the phone**, as after
   an update at night. Its id, time, repeat and title are kept in
   device-protected storage, and a direct-boot receiver sets it again. Tokens
   and other tasks are not in that storage. Until the first unlock the screen
   shows only "Alarm" and the time; Stop and Snooze work, and the server is
   told after the unlock.
7. **Asking for an alarm is the permission to ring.** The ring-escalation
   setting covers only the ring for ignored meetings and events, which is
   unchanged. When Android withholds notifications, exact alarms or full
   screen, chat and Today say so, with a button to the setting.
8. **Alarms are made in chat.** The edit sheet changes an alarm's title and
   time, deletes it, or turns it into another kind. It offers the Alarm kind
   only for an item that was an alarm when it opened, and has no "turn off":
   Delete, or "cancel my 8 am alarm" in chat, ends one for good.

## Alternatives considered

- **A separate `is_alarm` flag:** allows a "meeting that is also an alarm" with
  no meaning, and every reader of `kind` would need to look at both.
- **Handing the alarm to the phone's clock app (`ACTION_SET_ALARM`):** it can't
  be reliably moved or cancelled from chat, or known to have been stopped.
- **Reusing the meeting ring's screen and JS scheduling:** its sound lives in
  the screen, which Android doesn't open on a phone in use, and it is only set
  when JS runs.

## Consequences

### Positive

- An alarm works offline and with the app closed or swiped away, and is set
  again after a restart and an app update.

### Negative

- An alarm's title is in storage that is readable before the phone is unlocked.
- One due while the phone was off rings when it is back on if that is within ten
  minutes, and is shown as missed after that.
- The phone plans later rings itself for daily and weekly alarms only. One that
  repeats every N days needs the server to record its Done first, so it does not
  ring again if that Done is undone and never redone, or if the phone stays
  offline past the next due time.
- After a force stop nothing rings until the app is opened, and a Do Not
  Disturb mode that silences alarms silences it. Android rules, for every app.
- It keeps its moment, not its clock time, when the user changes time zone.
- App versions from before this one treat an alarm as an ordinary task.
- It rings on the Android phone only. iOS has no such screen.

## References

- ADR-0015 (recurring), ADR-0019 (ring alarm), ADR-0041 (kinds), ADR-0044
  (task nudges), ADR-0052 (a Done names its occurrence)
- `backend/migrations/021_alarm_kind.sql`, `backend/app/services/alarm_rules.py`,
  `mobile/modules/ring-alarm/.../AlarmClock.kt`
- https://developer.android.com/develop/background-work/services/fgs/service-types#system-exempted
