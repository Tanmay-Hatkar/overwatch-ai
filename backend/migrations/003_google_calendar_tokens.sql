-- Migration 003 — Per-user Google Calendar OAuth tokens
--
-- Stores the OAuth credentials each user grants when they connect their
-- Google Calendar. One row per user. Replaces the single, machine-local
-- token.json used during early development — the hosted app has no
-- filesystem token, so credentials live in the database instead.
--
-- The GoogleCalendarProvider builds its API client from this row and
-- writes the row back when it refreshes an expired access token.
--
-- ON DELETE CASCADE: deleting a user wipes their stored Google
-- credentials immediately (a sensible privacy default).
--
-- expiry stays TEXT: it is google-auth's own naive-UTC ISO string, handed
-- back to google-auth verbatim.
--
-- Note: access_token / refresh_token are sensitive. They live only in
-- the database, never in the repo. Disconnecting calendar deletes the row.

CREATE TABLE IF NOT EXISTS google_calendar_tokens (
    user_id        UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    access_token   TEXT NOT NULL,
    refresh_token  TEXT,
    token_uri      TEXT NOT NULL DEFAULT 'https://oauth2.googleapis.com/token',
    client_id      TEXT NOT NULL,
    client_secret  TEXT NOT NULL,
    scopes         TEXT NOT NULL,
    expiry         TEXT,
    created_at     TIMESTAMPTZ NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL
);
