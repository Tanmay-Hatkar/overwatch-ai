# 0046: The guard plan covers the coming days, worked out on the phone

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** Tanmay Hatkar

## Context

ADR-0034 caches the guard's plan on the phone, but only for today
(`GET /focus/today`), and only when the app runs. A focus block planned
yesterday for today was therefore not guarded until Hyperfocus was opened,
which is exactly when the popup is needed most.

`GET /commitments` already returns everything that decides when a block is
guarded: start, length, repeat, status and the focus flag.

## Decision

1. **Each sync hands over today plus the next seven days.** Today's
   blocks still come from `GET /focus/today`. The later days are worked out on
   the phone from `GET /commitments?status_filter=open` by a pure helper,
   `mobile/src/lib/guardDays.js`, following `focus_rules.py`. Daily and weekly
   repeats are included. Seven days after today always holds the next weekly
   repeat.
2. **Both requests must succeed.** If either fails, the previous plan stays,
   with the days it already covers, instead of being cut back to today.
3. **The Today card still speaks only about today.** It gets today's blocks
   alone; the coming days go only to the native guard.
4. **Every task change made in the app syncs the plan.** Besides Today, the
   guard screens and app start, one best-effort sync follows each of these
   once it is saved: a chat reply that added, changed, finished or deleted a
   task, Undo in chat, a day plan locked in, "Move to tomorrow" and "Let it
   go" in Reflect, and Done on a reminder. The screen doesn't wait for it, and
   a failed sync shows no error and leaves the change in place.
5. **The popup shows the task and when it ends.** A real block shows its task
   text, then "You planned this until 5:00 PM". This replaces the part of
   ADR-0034 decision 4 that shows the block's `reminder_phrase`. The phrase
   stays in the cached plan because the "Test the guard" popup uses it.

The plan changes need no new endpoint, permission or background job.

## Alternatives considered

- **A date range on `/focus/today`:** one source of the rule, but it needs a
  server release before the app can use it.
- **Background refresh:** also picks up changes made elsewhere, but adds a
  scheduler and battery cost. Seven days ahead covers the common gap without it.

## Consequences

### Positive

- The popup works on days the app isn't opened, also offline.

### Negative

- The occurrence rule now lives in Python and in JS and must be kept in step.
- After more than seven days without opening the app, the guard goes quiet.
- The plan is as old as the last successful sync. If the sync after a change
  fails, for example offline, the guard keeps the older plan until the next one.
- Done on a reminder reaches the server and the guard only while the app is
  running. If it isn't, the tap is handled when the app next starts, and until
  then the finished block can still show the popup.
- The later days use the time zone the phone was in at the last sync.

## References

- ADR-0029 (focus rules), ADR-0034 (distraction guard), ADR-0015 (recurrence)
