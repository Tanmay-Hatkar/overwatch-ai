# 0049: Follow-ups are day tasks that repeat from when they were done

- **Status:** Accepted
- **Date:** 2026-12-28
- **Deciders:** Tanmay Hatkar

## Context

"Applied to Acme, follow up every 4 days" had no home. Only daily and weekly
repeats existed (ADR-0015) and the chat said so. A task with a date had to have
a time, so a follow-up "on Friday" became 9 AM Friday, with a reminder. The
owner's words: "a reminder for a follow up is useless", and "if I have to
follow up then that is a scheduled task": it should be on the list on the day.

They also want the app to notice when something is odd (it lands on a Sunday;
several with no reply; five on one day; the same one moved three times; "we'll
decide by Friday") and ask, with the user deciding.

## Decision

1. **A task can have a day and no time: `due_on DATE`.** It has `due_at` or
   `due_on`, never both. It shows under "Anytime today" on its day and
   nothing buzzes for it: the Android nudge planner (ADR-0044) leaves day
   tasks out altogether, so no slot, carry-over or must-do nudge. One the user
   gives a time has `due_at` and reminds like any other task.
2. **`recurrence = 'every_n_days'` with `repeat_every_days` (2 to 60).** The
   next one is N days after the user's local day it was finished, not after
   the planned day. The same row moves on (as in ADR-0015), so there is never a
   second copy. Daily and weekly are unchanged.
3. **A `follow_up` kind.** With no time it always gets a day. The server counts
   the days and puts the next one in the reply; the LLM only reads the interval.
4. **Two questions, from plain rules, asked once.** They are returned in the
   response to the request that added or finished the follow-up. Each answer
   carries the change it stands for. They are not stored, so an unanswered one
   changes nothing and doesn't come back. This first version asks about a
   Sunday and the third one with no reply. **Deferred to separate work:** five
   follow-ups on one day, the same one moved three times, "we'll decide by
   Friday", and offering "try someone else" when there is no reply.
5. **"Acme replied" closes the series** through `close_commitment` as
   `abandoned` (ADR-0043). `done` would only schedule the next one.
6. **An every-N-days item stores the local day it was last finished
   (`last_done_on`).** Done sets it and Undo puts it back. The evening
   reflection counts one as done only on that day, so moving, renaming or
   re-spacing it doesn't count. Daily and weekly items keep the ADR-0015
   heuristic.

## Alternatives considered

- **`due_at` at midnight or noon plus an "all day" flag:** rejected. Everything
  that reads `due_at` would have to know the flag, and forgetting it means a
  buzz. With `due_on`, forgetting means the task shows without its day.
  It would also shift by a day when the user changes timezone.
- **Counting from the planned day:** rejected; following up late would put the
  next one too soon after.
- **Storing the open question:** would survive closing the app, but needs state
  and rules for clearing it. Asking once and moving on is what was asked for.
- **Asking the LLM whether something is odd:** slower, costs a call, and isn't
  repeatable. "Is it a Sunday" is a rule.

## Consequences

### Positive

- "No reminder" holds by construction for anything that schedules by `due_at`.
- Anything else can repeat every N days too ("water the plants every 3 days").

### Negative

- A question is missed if the app closes before it is answered, or if a timed
  follow-up is finished from its notification.
- App versions from before this one list a follow-up under "Anytime today" from
  the start and nudge for it like any task with no time.
- Code that treats "no `due_at`" as "any day" must also look at `due_on`.

## References

- ADR-0015 (recurring commitments), ADR-0017 (stale-plan check-in), ADR-0041
  (kinds), ADR-0043 (closing from chat), ADR-0044 (task nudges)
- `backend/migrations/020_follow_ups.sql`, `backend/app/services/follow_up_rules.py`
