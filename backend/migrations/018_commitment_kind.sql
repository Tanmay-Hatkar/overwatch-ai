-- Migration 018 — Commitment kinds (ADR-0041)
--
-- Every commitment says what sort of item it is, so chat and the planner
-- can save "meeting with Sam at 3" as a meeting and "remind me to call mom"
-- as a reminder, and the app can show which is which:
--
--   todo     something to get done; may have no time, or a due-by
--   meeting  with other people, at a fixed time
--   event    an appointment or social plan, at a fixed time
--   reminder a nudge at a moment, no length
--   focus    a guarded deep-work block
--   routine  a recurring personal habit (gym, nap, meals)
--
-- Existing rows get a kind from what they already hold: guarded (focus)
-- means focus, a length means event, anything else is a todo.

ALTER TABLE commitments ADD COLUMN kind TEXT;

UPDATE commitments
   SET kind = CASE
                WHEN focus THEN 'focus'
                WHEN duration_minutes IS NOT NULL THEN 'event'
                ELSE 'todo'
              END;

ALTER TABLE commitments ALTER COLUMN kind SET DEFAULT 'todo';
ALTER TABLE commitments ALTER COLUMN kind SET NOT NULL;
ALTER TABLE commitments ADD CONSTRAINT commitments_kind_check
    CHECK (kind IN ('todo', 'meeting', 'event', 'reminder', 'focus', 'routine'));
