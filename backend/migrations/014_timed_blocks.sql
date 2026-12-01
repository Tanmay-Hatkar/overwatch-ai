-- Migration 014 — Timed blocks (ADR-0027)
--
-- A commitment used to be a point in time: a start (due_at) and nothing
-- else, so "prep at 2:30 for 90 minutes" lost its length (the chat prompt
-- folded it into `text` as "Prep (1.5 hours)"). These two columns make a
-- planned item a real block the app can guard:
--
--   duration_minutes — how long the block runs from due_at. NULL means
--     "no length known" (a plain reminder or a todo), not zero; existing
--     rows stay NULL.
--   focus — 1 when the user wants the block guarded against distractions,
--     0 otherwise. Existing rows default to 0: nothing is guarded unless
--     the user asked for it.

ALTER TABLE commitments ADD COLUMN duration_minutes INTEGER;
ALTER TABLE commitments ADD COLUMN focus INTEGER NOT NULL DEFAULT 0;
