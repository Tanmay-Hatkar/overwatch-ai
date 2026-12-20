# 0027: Commitments become timed blocks (duration + focus on the commitment)

- **Status:** Accepted
- **Date:** 2026-11-30
- **Deciders:** Tanmay Hatkar

## Context

Overwatch is being turned into a productivity app that plans the user's day and
keeps distractions away while they work. To keep distractions away during a
block, the app needs to know when the block ends, not only when it starts.

A commitment had a start (`due_at`) and no length. "Prep at 2:30 for 90 minutes"
lost the 90 minutes. The chat prompt even asked for a length (`clarify_kind:
"duration"`) and then folded the answer into the title ("Team meeting (1 hour)")
because there was no field to put it in. A length kept in the title can't be
scheduled, shown as a block, or guarded.

## Decision

Add two columns to `commitments` (migration 014) and expose them across the
whole stack (model, repository, service, `/commitments`, chat, parser, mobile):

- `duration_minutes INTEGER NULL`: the block length from `due_at`, 1..1440.
  `NULL` means no length is known. It does not mean zero.
- `focus INTEGER NOT NULL DEFAULT 0`: whether the block is guarded against
  distractions. Guarding is opt-in, so existing rows and unspecified captures stay
  unguarded.

Rules:

- **A block needs a start.** The LLM pipelines drop a length that has no `due_at`,
  and the mobile form hides the length and the guard until a due time is set.
- **The LLM emits the length as structured data.** Both prompts return
  `duration_minutes` and `focus` as JSON fields and must keep the length out of
  `text`. Parsing is lenient (`services/timed_block_fields.py`): a malformed or
  out-of-range length is dropped with a warning, and the commitment is still
  created. This is the same policy as `reminder_lead_minutes`.
- **PATCH can clear the length.** An explicit `"duration_minutes": null` clears
  it, and leaving the key out keeps it. The service distinguishes the two with
  Pydantic's `model_fields_set`. An explicit `"due_at": null` clears the
  start, so it also clears the length and turns the guard off.
- A recurring block keeps its length and its guard when it rolls forward.

## Alternatives considered

- **Store an `end_at` timestamp instead of a duration:** rejected. Recurring
  commitments roll `due_at` forward (ADR-0015), so a stored end would have to roll
  with it. Every edit to the start would also need a matching edit to the end.
  "For 90 minutes" is how people state it, and the end is easy to derive.
- **Keep the length in `text`:** rejected. It can't be queried, guarded, or
  edited apart from the title. This is the current behaviour, and it is the
  problem being fixed.
- **A separate `blocks` table that links to commitments:** rejected for now. Every
  timed block is a commitment, and a join would add complexity without adding a
  capability. A later milestone can split them if blocks get their own lifecycle,
  for example calendar-sourced blocks.
- **Turn on `focus` for every timed block:** rejected. An unasked-for guard is
  intrusive, and a block such as a meeting or a meal doesn't need one.

## Consequences

### Positive

- "Prep at 2:30 for 90 minutes" is stored as a real, guardable block. Later
  milestones can build distraction blocking and a day timeline on top of it.
- Titles stay clean. The duration clarify chip now fills a field.
- Older clients keep working: both fields are optional on create and default
  safely.

### Negative

- Chat can set and change a length but cannot clear one, because `null` in the
  LLM's JSON means "unchanged". To clear a length the user has to use the edit
  form.
- `focus` is only stored for now. Nothing enforces it until the
  distraction-guarding milestone ships, so a guarded block does not yet behave
  differently.

## References

- `backend/migrations/014_timed_blocks.sql`
- ADR-0015 (recurring commitments), ADR-0021 (reminder phrasing: the same lenient
  LLM-field policy)
