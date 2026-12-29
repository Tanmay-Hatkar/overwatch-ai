# 0052: A Done names its occurrence, and every repeating item its last done day

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Tanmay Hatkar

## Context

Finishing a repeating commitment moves the same row to its next time
(ADR-0015). Two things were wrong around that.

**A Done could count twice.** A Done on a notification is queued on the phone
and retried until the server answers (ADR-0044). When the server applied it but
the reply was lost, the retry moved the row on again: tomorrow's gym silently
disappeared.

**The evening's counts disagreed with its list.** Daily and weekly items had no
record of being finished, so the reflection guessed: "changed today and now due
later" (ADR-0015, kept by ADR-0049). Moving or renaming one counted as done.
"Still open" also counted timed tasks of coming days, which the list under the
note leaves out, and the number was saved with the note, so clearing the list
didn't change it.

## Decision

1. **A Done may carry `occurrence_due_at`,** the `due_at` of the occurrence
   being finished. If a repeating commitment is already due later than that, the
   server changes nothing and answers with the commitment as it is, so the
   phone's queue drops the write. Without the field a Done works as before.
   Times are compared to the millisecond, which is all the phone keeps.
2. **The phone's queue stores the occurrence with the Done.** For a routine last
   seen on an earlier day it is that day's own time, so a real Done for Tuesday
   is not taken for Monday's sent again.
3. **`last_done_on` is set for every repeating item,** not only every-N-days
   ones. The reflection counts one as done today by that day alone. This
   replaces the guess, and point 6 of ADR-0049 for daily and weekly items.
4. **"Still open" is open items from today, earlier days, or with no day.** The
   server and the app apply the same rule, and the tile shows the length of the
   list. A routine with no time that was done today is not still open. The saved
   number is used only when the list can't load.

## Alternatives considered

- **An idempotency key per Done:** also works, but needs a table of seen keys
  and a rule for clearing it. The occurrence's time is already known and says
  what is meant.
- **Storing the last finished occurrence:** would also tell a rescheduled item
  from a finished one, at the cost of a column. See the first negative below.
- **Asking the server to regenerate the note after each change on Reflect:** an
  LLM call per tap, to update a number the app can count.

## Consequences

### Positive

- A retried Done is safe for daily, weekly and every-N-days items.
- Upcoming (ADR-0051) shows a weekly task as done on the day it was last done,
  as it already did for every-N-days ones. Only the latest finish is kept, and
  daily ones stay named once in a line.
- The count always matches the list. Editing a routine never counts as done.

### Negative

- If an item is moved later while a Done for its old time is still queued, that
  Done is ignored and the item stays open. That is visible and one tap to fix;
  a skipped day is neither.
- A routine with no time has no occurrence to name. A retried Done can still
  add to its `times_done`, which nothing shows; no day is lost.
- Routines finished on the day of the release, before it, are not counted that
  evening.
- The note's sentences can mention something cleared since. They are rewritten
  the next time the tab is opened.

## References

- ADR-0015, ADR-0018, ADR-0044, ADR-0049, ADR-0051
