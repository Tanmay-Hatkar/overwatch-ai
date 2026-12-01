-- Migration 015 — Focus rules (ADR-0029)
--
-- What clients need to guard a focus block, and what they report back.
--
--   distraction_targets — the apps and sites a user calls distracting.
--     kind is 'android_package' (e.g. com.instagram.android) or
--     'web_domain' (e.g. youtube.com, matching its subdomains). The value is
--     a bare identifier, never a URL. One row per (user, kind, value).
--
--   focus_events — what the user did when a guarded block caught them:
--     went_back, moved, snoozed, or dismissed. Only the outcome is stored.
--     There is no column for the app, site, or URL that triggered it:
--     detection happens on the device and stays there (ADR-0029).

CREATE TABLE IF NOT EXISTS distraction_targets (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('android_package', 'web_domain')),
    value      TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, kind, value)
);

CREATE TABLE IF NOT EXISTS focus_events (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL,
    commitment_id TEXT NOT NULL REFERENCES commitments(id) ON DELETE CASCADE,
    outcome       TEXT NOT NULL
                  CHECK (outcome IN ('went_back', 'moved', 'snoozed', 'dismissed')),
    occurred_at   TEXT NOT NULL,
    created_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_focus_events_user_block ON focus_events(user_id, commitment_id);
