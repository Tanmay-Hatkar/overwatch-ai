-- Migration 001 — Initial schema
--
-- The tables that existed before the migration system was introduced.
-- Captured here so a fresh database (e.g. a new dev clone or a new
-- production environment) reaches the same state as an existing one.
--
-- Postgres dialect (ADR-0038): ids are UUIDs, instants are TIMESTAMPTZ
-- (stored as UTC), calendar days are DATE.

CREATE TABLE IF NOT EXISTS commitments (
    id          UUID PRIMARY KEY,
    text        TEXT NOT NULL,
    due_at      TIMESTAMPTZ,
    status      TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS briefings (
    id            UUID PRIMARY KEY,
    date          DATE NOT NULL,
    content       TEXT NOT NULL,
    today_count   INTEGER NOT NULL,
    overdue_count INTEGER NOT NULL,
    generated_at  TIMESTAMPTZ NOT NULL,
    CONSTRAINT briefings_date_key UNIQUE (date)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
    id          UUID PRIMARY KEY,
    endpoint    TEXT NOT NULL UNIQUE,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL
);
