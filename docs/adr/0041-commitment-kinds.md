# 0041: Commitment kinds — todo, meeting, event, reminder, focus, routine

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Tanmay Hatkar

## Context

Every commitment looked the same: a text, an optional time, and since
ADR-0027 an optional length and guard. The developer wants chat to
"know how to put it as a meeting, or a todo", so "meeting with Sam at 3",
"remind me to call mom", "I need to finish the report" and "deep work 2
hours" each land as what they are, and the app shows which is which.

Without a kind, the chat prompt had to guess lengths ("team meeting at 2"
was answered with "how long should I block?"), the planner's blocks were
indistinguishable from todos, and the Today list gave no hint whether a row
was a meeting with someone or a nudge.

## Decision

1. **A `kind` column on commitments**, one of `todo`, `meeting`, `event`
   (an appointment or social plan), `reminder`, `focus` (a guarded work
   block) and `routine` (gym, nap, meals). `NOT NULL`, default `todo`, with
   a check constraint. Migration 018 back-fills existing rows from what they
   already hold: `focus = true` → focus, a `duration_minutes` → event,
   anything else → todo.
2. **Routine earns its place.** The planner schedules gym, naps and meals
   all the time; calling them todos or events reads wrong, and a habit is
   neither a task to finish nor an appointment with someone.
3. **The kind drives defaults, on the server, for every path**
   (`services/commitment_kinds.py`, applied in `CommitmentService.create`
   and on a kind change in `update`): a timed meeting with no length gets
   30 minutes and a timed event 60 (`KIND_*_DEFAULT_MINUTES`); meetings,
   events and reminders are never guarded; a timed focus block is always
   guarded (60 minutes when no length is given); todos and routines keep
   what they were given, so a todo may be undated or have a due-by. A
   create with no kind infers one with the back-fill rule, so old clients
   keep working.
4. **Chat and the planner pick the kind.** The intent prompt has a `kind`
   field with a few phrasings per kind; a meeting or event with a time but
   no length is now added (with the default) instead of asking how long.
   The reply names the kind and the time ("Added a meeting with Sam, Tue
   Dec 22, 3 to 3:30pm"). A modify can change the kind ("make that a
   meeting"). The planner returns an `item_kind` per block; locking in saves
   it (a task with none is a focus block if guarded, else a todo).
5. **Mobile shows it lightly.** A small muted icon and word on each row of
   Today (`lib/kinds.js`), the kind's icon on each task in the plan card,
   the kind in the chat receipt ("Added a meeting: …"), and a "What is it?"
   chip row in the add/edit sheet. Picking Focus turns the guard on;
   Meeting, Event or Reminder turn it off.

## Alternatives considered

- **Infer the kind on the fly from the other fields, no column:** rejected.
  "Meeting with Sam" and "dentist" have the same fields; the difference is
  what the user said, which only the capture step knows.
- **Free-text tags:** rejected for the same reason ADR-0023 cut manual
  grouping: ceremony, and nothing can hang defaults on a free-text tag.
- **More kinds (call, errand, deadline):** rejected for now. Each extra
  kind is one more thing to classify wrongly; calls are meetings, errands
  are todos, a deadline is a todo with a due-by.
- **Kind decides reminders (e.g. reminders ring, todos don't):** rejected.
  Every timed commitment keeps the same reminder behavior (ADR-0021); kind
  only changes defaults and display.

## Consequences

### Positive

- Captures read back as what the user meant, with sensible lengths, and
  meetings stop prompting a "how long?" question.
- Today, the plan card and receipts tell a meeting from a nudge at a glance.
- One server-side rule set, so chat, planner and the form agree.

### Negative

- One more field for the LLM to get right; a wrong kind only changes an
  icon and defaults, and the user can change it in the sheet or by asking.
- Back-filled kinds are approximate: a length without a guard became an
  event even when it was really a todo block.

## References

- ADR-0021 (recall phrasing), ADR-0023 (no manual grouping), ADR-0027
  (timed blocks), ADR-0040 / ADR-0042 (day planner)
