# 0051: Upcoming, a page for looking around beyond today

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Tanmay Hatkar

0050 is taken by the alarms work, still on its own branch.

## Context

Today answers "what do I do now". Anything on another day was only in its
"From earlier" and "Coming up" lists, mixed together. The owner asked for "a
different page where I can have a look at all these things other than today",
at least for days with something planned, covering last week, this week and
maybe next week.

ADR-0022 removed the weekly calendar grid and ADR-0023 cut moving tasks from a
list. Both reasons still hold: this must not become another calendar or tracker.

## Decision

1. **A fifth tab, Upcoming, with Last week, This week and Next week.** Weeks run
   Monday to Sunday on the phone's clock, like weekly goals (ADR-0026). It is a
   list of days, not a grid, and days with nothing on them are left out. An empty
   week is one line. No counts, percentages, streaks or summaries.
2. **A task open on a past day can move in one tap:** Today, Tomorrow or Pick a
   day (up to the end of next week), with Undo for 10 seconds. This reverses
   ADR-0023 for these tasks only. Tasks with no day get the same choices once,
   under "Needs a day" at the end of This week.
3. **A move follows the rules already in the app.** A day task (ADR-0049) changes
   day and stays silent. A timed task keeps its clock time; moved to today after
   that time, it takes the next slot left today. A task with neither gets 9 AM,
   as in the evening reflection, so it still has a reminder. The Undo bar says
   the time, and says so when a weekly task now repeats on another weekday.
4. **Repeats:** an open weekly task also shows on its later weeks. Daily ones are
   named once in a line, since they would fill every day; a week with only those
   says nothing else is planned. An every-N-days one
   shows only its next day, because the one after depends on when it is done.
   Ticking a repeating task moves it on at once, so the same 10-second Undo puts
   it back. There is one Undo at a time, for the latest move or tick.
5. **No server change.** It reads `GET /commitments`, `GET /calendar/today`
   and `GET /calendar/connection`.
6. **Today and Upcoming share one hook, `useCommitments`,** so ticking, editing
   and moving do the same thing on both.

## Alternatives considered

- **A week grid:** rejected in ADR-0022, and it doesn't fit a phone.
- **More sections on Today:** Today is for doing; this would bury it.
- **Replacing a tab:** each of the four is part of the daily loop. ADR-0033
  rejected a fifth tab for the morning brief as crowding; this one is a place of
  its own, and the labels are kept to one line.
- **A new calendar endpoint for the whole week:** would fill in the other days.
  Left out to keep this to the app; it is the natural next step.

## Consequences

### Positive

- What slipped is visible and moving it takes one tap, without a judgement.

### Negative

- Google Calendar events show on today only. With a calendar connected, a line
  on the page says so.
- Last week can't show everything that was done:
  - Daily and weekly tasks keep no record of past finishes, so none show.
  - An every-N-days task keeps only its latest finish. Done on Dec 24 and again
    on Dec 29, it shows on Dec 29 only.
  - A finished task shows on the day it was planned for, not the day it was
    done. One due Dec 10 and done Dec 24 shows in none of the three weeks.

  When the user has a repeating task, a line on Last week says finished ones may
  not be listed. The follow-up is a finish history on the server: one record for
  each finish, with its day.

## References

- ADR-0022, ADR-0023, ADR-0026, ADR-0033, ADR-0049
- `mobile/src/lib/upcoming.js`, `mobile/src/lib/moveDay.js`
