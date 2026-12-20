# 0043: Close and delete commitments from chat with one `close_commitment` intent

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Tanmay Hatkar

## Context

Chat could create and edit commitments but not end them. Asked to delete
items, the assistant replied "I can't delete items, but let me know the new
tasks you'd like to add for today": the request fell through to `general`.
"Did it", "never mind X" and "delete X" are the most natural things to say
to a commitment tracker, and the app's whole interface is chat. Ending a
commitment was only possible from the Today screen (`PATCH` / `DELETE
/commitments/{id}`).

Two kinds of ending exist. Closing (done, or abandoned by choice) keeps a
record, which the evening reflection and stale-plan check-in rely on.
Deleting removes a row permanently, and is right for items added by mistake.
Abandoning was previously only reachable through the stale-plan check-in
(ADR-0017).

Since this was first proposed, chat gained the day planner (ADR-0040,
ADR-0042), whose adjustments ("drop the emails") use the same words as
closing a commitment, commitment kinds (ADR-0041), so "my meeting with Sam"
names a meeting, and receipts with Undo under replies (ADR-0033).

## Decision

Add one chat intent, `close_commitment`, with:

- `target_commitment_ids`: one or more ids from the existing "Editable
  commitments" prompt block (the single `target_commitment_id` field is also
  accepted, because models reuse `modify_commitment`'s shape). That block now
  names a commitment's kind when it isn't a todo (`kind=meeting`);
- `close_action`: `done` | `abandoned` | `deleted`.

`done` and `abandoned` go through `CommitmentService.update`, so a recurring
commitment marked done rolls forward as it does from the checkbox. `deleted`
calls `CommitmentService.delete`. The prompt maps "I finished X" to `done`,
"drop / cancel / never mind X" to `abandoned`, and allows `deleted` only when
the user explicitly says delete / remove / erase / clear. It requires
`clarify` (`confirm_target` chips) when more than one item could match.

Guards in `ChatService`, independent of the model:

- Each id must be an open commitment owned by the user; anything else is
  skipped.
- One message closes at most `chat_max_close_targets` (default 10), so a
  misread "clear it all" can't wipe a whole list.
- If nothing could be applied, the reply is replaced with an honest one,
  the same pattern as goals (ADR-0026).
- While a day plan awaits confirmation, a drop or delete aimed at one of the
  plan's task blocks, or at nothing on the open list (a task only the plan
  has), is a change to the plan: the turn is handled as `plan_day` and
  nothing is closed. Marking something done, or cancelling a timed item the
  plan only shows as a fixed block (a meeting), still closes it. The prompt
  says the same, and this check covers a model that gets it wrong.

`ChatResponse` gains `closed` (the commitments as they were just before
closing) and `close_action`. The mobile chat shows a receipt under the reply
("Done: Finish the report", "Dropped: Meeting with Sam", "Deleted: Do
laundry, Hit the gym"). Done and dropped receipts have Undo, which sets each
commitment open again at the `due_at` it had (so a recurring item that
rolled forward gets its old time back). Delete receipts have no Undo.

The prompt's `general` rule also now says: if you can't do something, say
so in one sentence, and don't steer the user toward adding tasks.

## Alternatives considered

- **Three intents (`complete_` / `abandon_` / `delete_commitment`):**
  rejected. Same target-finding logic three times, and about three times the
  prompt growth on a prompt that is already long.
- **Only status changes, no hard delete:** rejected. Mistakenly added items
  would clutter the list and the reflection, and the user's first ask was
  literally "delete".
- **Confirmation turn before every delete:** rejected for now. It doubles
  the LLM calls, and the unambiguous case is the common one. Ambiguous
  targets already go through `clarify`.
- **Soft delete with undo:** deferred. It needs a schema change (a
  `deleted_at` column, plus filtering everywhere). Worth doing if a wrong
  delete actually happens in use.
- **Leave plan adjustments to the prompt alone:** rejected. A model that
  reads "drop the emails" as closing the emails todo would abandon a real
  commitment while the user only meant to edit an unsaved plan.

## Consequences

### Positive

- Every lifecycle action is reachable from chat: add, edit, done, drop, delete.
- Abandoning is no longer locked behind the stale-plan check-in.
- Server-side guards (scoping, open-only, cap, pending plan) bound the
  damage of a hallucinated id or a misread plan adjustment.
- A wrong done or drop is one tap to take back.

### Negative

- A delete from chat is permanent. A wrong target is unrecoverable until
  soft delete exists; the guard against this is the prompt's `clarify` rule.
- While a plan is pending, "drop X" can't abandon a todo the plan includes;
  the user drops it after locking in or dismissing the plan.
- The system prompt grows by about 700 tokens.

## References

- `backend/app/services/chat_service.py` (`_apply_close_intent`,
  `_is_plan_adjustment`)
- `backend/app/prompts/chat.py` (intent 10)
- `mobile/src/lib/chatReceipts.js` (`closeReceipt`)
- ADR-0017 (stale-plan abandon), ADR-0026 (honest fallback reply pattern),
  ADR-0033 (chat receipts), ADR-0040 / ADR-0042 (day planner), ADR-0041
  (commitment kinds)
