-- Migration 019 — The starred must-do (ADR-0044)
--
-- The user can star one open task as the day's must-do. Only the must-do
-- gets the escalating nudge ladder on the phone; every other task gets one
-- quiet nudge. The service keeps at most one open must-do per user: starring
-- a task unstars the others.

ALTER TABLE commitments ADD COLUMN must_do BOOLEAN NOT NULL DEFAULT FALSE;
