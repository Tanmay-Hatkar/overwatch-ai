-- Migration 016 — Private usage log (ADR-0036)
--
-- What the mobile app did and what went wrong in it, for the developer's
-- own dogfooding review: app opens, screen views, block and plan changes,
-- distraction nudges and the answers to them, reminders, onboarding and
-- permission steps, and client errors (exceptions, failed API calls,
-- native module failures).
--
--   type            — one of the event names in app/models/usage.py.
--   client_event_id — generated on the phone; retrying an upload never
--                     stores the same event twice (UNIQUE per user).
--   occurred_at     — when it happened on the phone.
--   properties      — a small flat JSON object of ids, counts, durations,
--                     enum values, package names and domains. Never chat
--                     text or plan text: the model rejects those keys and
--                     caps value length. JSONB, so it can be queried
--                     directly (properties->>'screen').
--   received_at     — when the server stored it.

CREATE TABLE IF NOT EXISTS usage_events (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_event_id TEXT NOT NULL,
    type            TEXT NOT NULL,
    occurred_at     TIMESTAMPTZ NOT NULL,
    properties      JSONB NOT NULL DEFAULT '{}'::jsonb,
    received_at     TIMESTAMPTZ NOT NULL,
    UNIQUE (user_id, client_event_id)
);

CREATE INDEX IF NOT EXISTS idx_usage_events_user_time ON usage_events(user_id, occurred_at);
