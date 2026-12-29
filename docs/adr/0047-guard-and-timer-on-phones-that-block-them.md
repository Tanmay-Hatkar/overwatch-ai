# 0047: Say what the phone blocked, and be on time where Android allows it

- **Status:** Accepted
- **Date:** 2026-12-28
- **Deciders:** Tanmay Hatkar

## Context

A full test on a Redmi K20 (Android 10, MIUI 12) found the guard, the
reminders and the timer failing in ways the app hid or denied:

- MIUI silently holds back a popup opened from the background, and opens it
  later inside Hyperfocus. The app had already logged it as shown and started
  its quiet time; the late test popup even said "the guard works".
- With MIUI's Autostart off (the default), swiping the app away stops the
  accessibility service for good. Its switch stays on in Settings, so the
  card kept saying "Guard ready". Off and on again doesn't help; a force stop
  followed by switching it on does.
- A reminder due 21:32 was held until 22:21. MIUI had put the app in
  Android's "rare" standby group, which may fire one alarm an hour while the
  phone isn't charging. The phone's `AlarmManagerService` exempts only
  alarm-clock alarms (and system ones), as standard Android 10 does.
- MIUI removes even an ongoing notification when the app is swiped away.
- The running timer was missing from the lock screen. Two rules in MIUI's
  system UI cause it: an app outside MIUI's own list stays off the lock screen
  until the user allows it, and a notification seen while the phone was
  unlocked is hidden there afterwards unless it carries the extra
  `miui.keptOnKeyguard`.

## Decision

1. **A popup counts as shown only once `NudgeActivity` is on screen.** Until
   then `NudgeLaunchTracker` holds it as pending; the shown event, quiet time
   and snooze state are written on resume. After 3 seconds, or as soon as
   Hyperfocus itself is opened, it counts as blocked: `nudge_blocked` goes to
   the usage log, the card and the test say so, and a late launch closes itself.
2. **"Guard ready" needs the service running**, not only switched on. The
   service reports being connected from within the app's process. After a
   10-second wait for a normal restart the card says the guard has stopped
   and gives the recovery that worked.
3. **Times the user chose are alarm-clock alarms** (`setAlarmClock`): a task's
   own time (also when a must-do asks "Should I stop?" then), a Later, and the
   end of a countdown. The cost is the alarm icon in
   the status bar and the "next alarm" line, which ADR-0019 already accepted
   for rings. Times the app picked (slots, later must-do steps, "Still on it?")
   stay ordinary exact alarms and may be late on such a phone.
4. **The timer's notification comes back with the process.** An Expo
   `ApplicationLifecycleListener` restores it whenever the process starts, for
   the guard's service, an alarm or the hourly refresh. No new service.
5. **The timer carries `miui.keptOnKeyguard`.** Other phones ignore it. Allowing
   the app on the lock screen at all remains the user's step.
6. **Xiaomi, Redmi and POCO phones get a list of the settings they need**, each
   with a button to the closest page and the path in words. It shows no ticks,
   because an app can't reliably read these settings.

Also from the same test: a ring whose time has already passed is never
scheduled, and every time in the app and its reminders follows the phone's
12/24-hour setting.

## Consequences

- The card can no longer claim protection the phone isn't giving, but it can
  only report a blocked popup after one was tried.
- A phone with any timed task ahead shows an alarm icon.
- A Xiaomi phone still needs its owner to allow background pop-ups, Autostart
  and lock-screen notifications. Without Autostart, a swipe stops the guard
  until a force stop, and hides the timer until the app is opened.
- Swiping the app away several times within a minute or two still leaves a gap
  of up to a few minutes: Android waits longer before each restart.
- Page names and settings intents are from MIUI 12. On other versions a button
  may land on App info, and the written path is the fallback.

## Alternatives considered

- **A foreground service for the guard and timer:** it adds a permanent
  notification and an always-on service, and the swipe kills the whole app
  process, so it would need Autostart too.
- **Asking the user for "No restrictions" battery use:** untested here, and one
  more setting to find; the alarm type removes the need for chosen times.
- **Showing the popup as a notification when blocked:** easy to miss while an
  app is opening, and a new feature rather than a fix.

## References

- ADR-0019 (rings and the alarm icon), ADR-0034 (guard), ADR-0044 and ADR-0045
  (reminders and the timer), ADR-0046 (guard plan)
