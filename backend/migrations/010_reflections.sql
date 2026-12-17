-- Migration 010 — Evening reflection cache
--
-- Mirrors the briefings table shape: one persisted reflection per
-- (user_id, date), regenerated when commitments change since it was
-- generated (see ADR-0004's caching strategy, reused here per
-- docs/adr/0018-evening-reflection.md).

CREATE TABLE IF NOT EXISTS reflections (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date            DATE NOT NULL,
    content         TEXT NOT NULL,
    done_count      INTEGER NOT NULL,
    open_count      INTEGER NOT NULL,
    abandoned_count INTEGER NOT NULL,
    generated_at    TIMESTAMPTZ NOT NULL,
    UNIQUE (user_id, date)
);
