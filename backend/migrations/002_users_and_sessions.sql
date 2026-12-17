-- Migration 002 — Users table for authentication (Slice 11)
--
-- Adds the users table for Google OAuth-based authentication.
-- Adding user_id columns to existing tables happens in migration 004
-- (Slice 12, multi-tenancy). This migration only stands up the auth
-- foundation.
--
-- Columns:
--   id             Stable internal identifier (UUID).
--   google_id      The "sub" claim from Google's id_token. Immutable.
--   email          User's email (from Google).
--   name           Display name from Google profile.
--   picture        Profile picture URL from Google (optional).
--   created_at     When the account was created.
--   last_login_at  Most recent /auth/me success.
--
-- The UNIQUE constraints already index google_id and email; no separate
-- indexes are needed.

CREATE TABLE IF NOT EXISTS users (
    id              UUID PRIMARY KEY,
    google_id       TEXT NOT NULL UNIQUE,
    email           TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    picture         TEXT,
    created_at      TIMESTAMPTZ NOT NULL,
    last_login_at   TIMESTAMPTZ NOT NULL
);
