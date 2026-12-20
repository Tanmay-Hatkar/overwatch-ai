-- Migration 014 — Timed blocks (ADR-0027)
--
-- A commitment used to be a point in time: a start (due_at) and nothing
-- else, so "prep at 2:30 for 90 minutes" lost its length (the chat prompt
-- folded it into `text` as "Prep (1.5 hours)"). These two columns make a
-- planned item a real block the app can guard:
--
--   duration_minutes — how long the block runs from due_at. NULL means
--     "no length known" (a plain reminder or a todo), not zero.
--   focus — true when the user wants the block guarded against
--     distractions. Defaults to false: nothing is guarded unless the user
--     asked for it.

ALTER TABLE commitments ADD COLUMN duration_minutes INTEGER;
ALTER TABLE commitments ADD COLUMN focus BOOLEAN NOT NULL DEFAULT FALSE;
