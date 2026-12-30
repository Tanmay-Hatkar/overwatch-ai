# 0053: Move a task in one tap

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Tanmay Hatkar

## Context

"Move it" on Today's Now card opened the full edit form, with the keyboard up.
The moment someone is behind is when a form is hardest to face, and moving a
plan forward is what the product is for (PRD §5). Task rows had no way to move
at all except opening that form.

## Decision

1. **"Move it" opens four choices:** +30 min, Later today, Tomorrow, Pick a
   time. Each shows the time it stands for. One tap applies it, with an Undo for
   10 seconds. Pick a time opens the edit sheet as before. Open task rows get
   the same through a clock button.
2. **What they mean.** +30 min counts from the task's time, or from now once
   that has gone. Later today is the first free gap that fits the task, at least
   an hour on (from now, or from its own time if that is still ahead today),
   between the user's open tasks and calendar events. Tomorrow keeps the clock
   time, or is 9 AM without one.
3. **A choice that would land past midnight, or change nothing, is hidden.**
4. **A day task (ADR-0049) gets only Tomorrow and Pick a time.** The others
   would give it a time, and so a reminder nobody asked for.
5. **A repeating item says its next ones follow the new time,** because there is
   one row per series (ADR-0015).

Today and Upcoming (ADR-0051) share the Undo bar, the buttons (`MoveChoices`),
and what a move says and undoes (`lib/moveDay.js`, `putBack` in
`useCommitments`). The choices differ on purpose: Upcoming moves between days,
Today between times. This reverses ADR-0023 on moving from a list for Today's
rows too.

"Move it" on the distraction popup still opens the edit sheet (ADR-0034).

## Alternatives considered

- **The nudges' fixed slots (9 AM, 2 PM, 7 PM) for Later today:** simple, but
  they ignore what is already planned, and there is none after 7 PM.
- **Swiping left on a row:** hidden, and easy to confuse with swiping to finish.
- **Moving only today's occurrence of a routine:** needs per-occurrence storage.

## Consequences

### Positive

- Replanning takes two taps and no typing, and can be taken back.

### Negative

- Titles of open rows are about 30dp narrower for the button.
- One more control on every open row.

## References

- ADR-0023, ADR-0025, ADR-0028, ADR-0034, ADR-0049, ADR-0051
