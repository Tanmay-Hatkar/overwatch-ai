-- Migration 021 — Alarms (ADR-0050)
--
-- "Set an alarm for 8" is a kind of its own: the phone rings at its time,
-- like an alarm clock, instead of showing a task nudge. An alarm always has
-- a time. Existing rows keep their kind: none of them was ever told apart.

ALTER TABLE commitments DROP CONSTRAINT commitments_kind_check;
ALTER TABLE commitments ADD CONSTRAINT commitments_kind_check
    CHECK (kind IN ('todo', 'meeting', 'event', 'reminder', 'focus', 'routine', 'follow_up',
                    'alarm'));

ALTER TABLE commitments ADD CONSTRAINT commitments_alarm_time_check
    CHECK (kind <> 'alarm' OR due_at IS NOT NULL);
