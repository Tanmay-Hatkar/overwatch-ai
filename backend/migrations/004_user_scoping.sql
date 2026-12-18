-- Migration 004 — Multi-tenancy: scope user-owned data by user_id (Slice 12)
--
-- Until now the app had login (users table) but commitments, briefings, and
-- push subscriptions were GLOBAL — every signed-in account shared one pool.
-- This migration adds a user_id foreign key to each user-owned table so each
-- user's data is isolated. After this, every repository read filters by
-- user_id and every write stamps it.
--
-- The SQLite version of this migration had to leave user_id nullable and
-- backfill pre-existing rows. A Postgres database starts empty (existing
-- data is copied in after the schema is built, scripts/copy_sqlite_to_postgres.py),
-- so user_id is NOT NULL with a real foreign key from the start.
--
-- Briefings also change uniqueness: one briefing per (user, date) instead
-- of one per date globally.

ALTER TABLE commitments
    ADD COLUMN user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE push_subscriptions
    ADD COLUMN user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_commitments_user_id        ON commitments(user_id);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id);

ALTER TABLE briefings
    ADD COLUMN user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE briefings DROP CONSTRAINT briefings_date_key;
-- The (user_id, date) unique index also serves "this user's briefings".
ALTER TABLE briefings ADD CONSTRAINT briefings_user_id_date_key UNIQUE (user_id, date);
