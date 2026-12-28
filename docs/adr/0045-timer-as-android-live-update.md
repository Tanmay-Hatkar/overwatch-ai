# 0045: The task timer is an Android Live Update, and a reminder phrase never outlives its time

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Tanmay Hatkar

## Context

ADR-0044 added native task nudges and a running timer in one ongoing
notification. Trying it on a real phone (Android 17) showed two gaps:

- **The timer was only in the shade.** It should work like a ride app's live
  trip card: on the lock screen, and as a chip in the status bar while other
  apps are open.
- **A nudge named the wrong time.** A task made in chat for 9:15 and moved by
  hand to 9:05 fired on time and said "You said you would study till 9:15".
  `reminder_phrase` is a sentence the LLM writes for the time the task has at
  that moment (ADR-0021). A manual edit changed `due_at` and left it behind.

## Decision

1. **The timer asks to be a Live Update** (promoted ongoing notification,
   Android 16+).
   - The module declares `POST_PROMOTED_NOTIFICATIONS` (granted at install)
     and calls `setRequestPromotedOngoing(true)`, from androidx.core 1.17.0.
   - The rest of what Android requires already held: standard style, ongoing,
     a title, no custom views, not colorized, a channel above minimum
     importance.
   - The chip shows the running clock from the notification's chronometer. A
     paused timer has none, so its chip says "Paused".
   - "Time's up" and "Still on it?" are promoted too: they replace the timer
     in the same notification while the clock is still running.
   - Older versions ignore the request and keep the ordinary ongoing
     notification.
   - From Android 14 the user can swipe an ongoing notification away. That
     only hides it: the timer keeps running (or stays paused). A hidden timer
     comes back silently when the app comes to the foreground and when the
     hourly background refresh runs, not at once.
2. **The timer is public on the lock screen** (`VISIBILITY_PUBLIC`): the task
   name and the clock show even when the phone hides sensitive notification
   content. Nudges keep the phone's default.
3. **A stored phrase goes when its time changes.** `CommitmentService.update`
   clears `reminder_phrase` when `due_at` changes and no new phrase comes with
   it. A recurring commitment moved by whole periods (rolled forward on Done,
   or moved back by Undo) keeps its clock time and weekday, and so its phrase.
4. **The phone states the time itself.** A timed nudge's body is the task's
   current range, worked out from `due_at` and `duration_minutes`
   ("9:05 PM – 9:20 PM"), and never the stored phrase, because the phone can't
   tell whether a phrase is stale. An untimed task still uses its phrase,
   unless the phrase names a clock time. The ring alarm for a meeting or event
   states the range too.
5. **Done on a notification also ends the distraction popup.** The guard's
   cached plan (ADR-0046) is synced by the app, which may not be running. The
   nudge module therefore shares the tasks it closed, and the day, with the
   guard, which skips their blocks that started by the end of that day. A
   daily block guards again the next day. Done just after midnight on last
   night's routine counts for the day before, so tonight's is kept. Reopening the task in the app ends
   this early, for one-offs and routines: once the server has accepted it, the
   app has the phone forget the task was closed, and withdraw a Done still
   waiting to be sent, before the nudges and the guard's plan are recalculated.
   An ordinary sync never does, because its list may predate the Done.

## Alternatives considered

- **A foreground service for the timer:** rejected. The system draws the
  clock, so nothing needs to run, and a service adds a permission and a type
  to justify. Live Updates don't need one.
- **`ProgressStyle` with a progress bar:** rejected for now. The bar moves
  only when the app reposts the notification, and a count-up has no end.
- **Regenerate the phrase on a manual edit:** rejected. It puts an LLM call,
  with its latency and failures, behind a time picker.
- **Rewrite the time inside the phrase on the phone:** rejected. The phrase is
  free text ("till 9:15", "at quarter past"), so it can't be edited reliably.

## Consequences

### Positive

- The timer can be read without unlocking or leaving the current app.
- A nudge's time is right for tasks already saved with a stale phrase, and
  with a server that doesn't have this change yet.

### Negative

- Anyone who can see the locked phone can read the running task's name.
- The user can turn Live Updates off per app, and phone makers may add rules
  of their own. The timer is then an ordinary ongoing notification.
- A timed nudge no longer uses the chat's wording. The title still has the
  user's own words for the task.

## References

- [Android: Live Updates](https://developer.android.com/develop/ui/views/notifications/live-update)
- ADR-0021 (reminder phrase), ADR-0044 (task nudges and timer).
