-- Migration 020 — Follow-ups as day tasks (ADR-0049)
--
-- "Applied to Acme, follow up every 4 days" is a task for a day, not a
-- reminder at a time:
--
--   due_on             the local calendar day a task belongs to when it has
--                      no clock time. Nothing buzzes for it. A task has a
--                      time (due_at) or a day (due_on), never both.
--   repeat_every_days  N for recurrence 'every_n_days' (2 to 60); the next
--                      one is N days after the day this one was finished.
--   times_done         how often a repeating task has been finished, so the
--                      third follow-up with no reply can ask whether to go on.
--   last_done_on       the user's local day an every-N-days task was last
--                      finished, so the evening reflection can tell a
--                      finished one from one that was only moved.
--
-- 019 is taken by the must-do branch, so this is 020.

ALTER TABLE commitments ADD COLUMN due_on DATE;
ALTER TABLE commitments ADD COLUMN repeat_every_days INTEGER;
ALTER TABLE commitments ADD COLUMN times_done INTEGER NOT NULL DEFAULT 0;
ALTER TABLE commitments ADD COLUMN last_done_on DATE;

ALTER TABLE commitments ADD CONSTRAINT commitments_time_or_day_check
    CHECK (due_at IS NULL OR due_on IS NULL);
ALTER TABLE commitments ADD CONSTRAINT commitments_repeat_every_days_check
    CHECK ((recurrence = 'every_n_days') = (repeat_every_days IS NOT NULL)
           AND (repeat_every_days IS NULL OR repeat_every_days BETWEEN 2 AND 60));

ALTER TABLE commitments DROP CONSTRAINT commitments_kind_check;
ALTER TABLE commitments ADD CONSTRAINT commitments_kind_check
    CHECK (kind IN ('todo', 'meeting', 'event', 'reminder', 'focus', 'routine', 'follow_up'));
