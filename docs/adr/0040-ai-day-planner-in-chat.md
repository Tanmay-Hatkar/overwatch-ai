# 0040: AI day planner in chat — propose a time-blocked day, save it only on "Lock it in"

- **Status:** Accepted; its today-only limit is superseded by ADR-0042 (plan any day)
- **Date:** 2026-12-18
- **Deciders:** Tanmay Hatkar

## Context

Chat turns each message into one intent and adds or changes one commitment
at a time. The developer wants to talk their day to the app — often by
voice, as a brain-dump ("today I have to finish the deck, call the bank and
hit the gym") — and have the AI plan the day for them. Nothing turned "here
is everything I have to do today" into a planned day.

A plan has to fit around what is already fixed (Google Calendar events,
commitments with a time), estimate lengths the user didn't give, order the
work sensibly, leave breaks, and never schedule anything in the past. It is
also a proposal: the user should see it, change it by talking ("move gym to
the evening", "drop the emails"), and only then commit to it. Replies are
read aloud by text-to-speech (a parallel voice task), so the reply has to
work as speech while the plan itself is shown on screen.

## Decision

1. **Two new chat intents, one dedicated planning call.** The existing
   intent call learns `plan_day` (plan today, a brain-dump of today's
   tasks, or any change to a plan awaiting confirmation) and
   `confirm_plan` (accept that plan as is). It only classifies them: for
   `plan_day`, `DayPlanService` makes a second LLM call with its own prompt
   (`prompts/day_plan.py`) that sees the fixed items, the user's unscheduled
   todos (by id), the current proposal, the conversation and the earliest
   start, and returns task and break blocks plus a reply. Folding the plan
   into the already long intent prompt would have hurt both jobs; the
   stale-check reply (ADR-0017) set the precedent for a small dedicated call.
2. **The server owns what is fixed and what is past.** Fixed blocks
   (calendar events from `CalendarService.list_local_day`, open timed
   commitments today) are added by the server from real data, never taken
   from the LLM, so the plan can't show a meeting that isn't there. A block
   the LLM starts before "now rounded up to 5 minutes", or on another day,
   is dropped. Lengths go through `timed_block_fields` like every other
   capture.
3. **The plan is not stored until it is locked in.** The proposal goes to
   the client in `ChatResponse.plan`; the client keeps the latest one on
   its chat turn and sends it back as `ChatRequest.pending_plan` with the
   next message, so an adjustment re-plans from it and `confirm_plan` saves
   it. No new table: the plan is the user's own data on its way to becoming
   commitments, and a proposal that is never confirmed leaves nothing behind.
4. **Locking in uses the existing commitment path.** "Lock it in" — the
   plan card's button (`POST /chat/plan/lock`, no LLM call) or said in chat
   — runs `DayPlanService.lock_in`: each task block becomes a commitment
   through `CommitmentService.create` (`due_at` + `duration_minutes`, focus
   when asked, lead 0, the block's recall line as `reminder_phrase`), so
   reminders and the Today timeline work as for any other block. A block
   that names an existing unscheduled one-off todo gives that todo a time
   instead of duplicating it. Breaks and fixed items are never saved. A
   block already over is skipped; one already running is saved from now.
   A lock-in is one transaction — a failure partway saves nothing — and a
   new task is skipped when an open commitment with the same text already
   starts inside the block's planned window, so a retried lock-in never
   saves a block twice (even a running block clipped to a different now).
   The button's lock-in is written to the conversation as "Lock it in" plus
   the reply, so the history reads the same either way.
5. **Receipt and Undo cover the whole plan.** The lock-in's receipt says
   "Locked in: N blocks" with the day's span; Undo deletes the blocks it
   created and clears `due_at` on the todos it scheduled, so they are
   unscheduled again (the plan's recall line stays as their
   `reminder_phrase`). A block already deleted counts as undone, so a
   retried or partial Undo can finish.
6. **Spoken first, list second.** The planner's reply is 1-3 sentences of
   plain prose — no lists, symbols or parentheses — summarizing the day and
   ending with "lock it in or tell me what to change". The list of blocks is
   the visual detail in the plan card.
7. **Usage log (ADR-0036).** `day_plan_proposed {blocks, tasks, adjusted}`
   and `day_plan_confirmed {created, scheduled, skipped, source}`, plus the
   usual `plan_created` per saved block with `source: chat_plan`. Counts
   only, never a block's text.
8. **A bigger token budget for this call only.** `call_llm` takes an
   optional `max_tokens`; the planner asks for `DAY_PLAN_MAX_TOKENS`
   (2000), since a whole day of blocks with recall lines runs past the
   default 500.

## Alternatives considered

- **Plan inside the single intent call** (like multi-add `items`):
  rejected. The intent prompt is already long, the plan needs its own rules
  and context (fixed spans, earliest start), and one call doing both would
  make each worse. Latency cost of the second call is accepted.
- **Store pending plans server-side** (a `day_plans` table): rejected for
  now. It needs a migration and expiry rules for something that is either
  confirmed within minutes or abandoned. The client-held proposal is lost if
  the app is closed before locking in; asking again re-plans.
- **Create commitments immediately and let the user undo**: rejected. The
  user asked to see and adjust the plan first; writing first would fire
  reminders and fill the Today timeline with blocks the user never agreed to.
- **Write the plan to Google Calendar**: out of scope. Calendar access is
  read-only (ADR-0031); commitments are the user's schedule.
- **Save breaks as commitments**: rejected. They would ring reminders and
  clutter the todo list; they are shown, not saved.

## Consequences

### Positive

- "Plan my day" or a spoken brain-dump becomes a whole day of timed blocks,
  with reminders, in one confirm.
- Adjustments are just more conversation, and work by voice.
- No schema change; lock-in reuses commitment creation, reminders and Undo.

### Negative

- Two LLM calls per planning turn (classification + plan).
- An unconfirmed plan lives only on the phone; closing the app before
  locking in loses it.
- The plan is today only: no multi-day planning, and recurring or
  already-timed todos are context, not something the planner moves.

## References

- ADR-0008 (conversational chat), ADR-0017 (dedicated small LLM call),
  ADR-0021 (recall phrasing), ADR-0027 (timed blocks), ADR-0031 (calendar
  read-only), ADR-0033 (chat receipts), ADR-0036 (usage log)
