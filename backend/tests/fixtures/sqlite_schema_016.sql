-- The final SQLite schema (after migration 016), schema only, for testing
-- scripts/copy_sqlite_to_postgres.py. Dumped from sqlite_master.

CREATE TABLE "briefings" (
    id            TEXT PRIMARY KEY,
    user_id       TEXT,
    date          TEXT NOT NULL,
    content       TEXT NOT NULL,
    today_count   INTEGER NOT NULL,
    overdue_count INTEGER NOT NULL,
    generated_at  TEXT NOT NULL,
    UNIQUE(user_id, date)
);

CREATE TABLE commitments (
    id          TEXT PRIMARY KEY,
    text        TEXT NOT NULL,
    due_at      TEXT,
    status      TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
, user_id TEXT, recurrence TEXT NOT NULL DEFAULT 'none', reminder_lead_minutes INTEGER NOT NULL DEFAULT 0, group_name TEXT NOT NULL DEFAULT '', stale_check_sent_at TEXT DEFAULT NULL, stale_check_acknowledged_at TEXT DEFAULT NULL, reminder_phrase TEXT, duration_minutes INTEGER, focus INTEGER NOT NULL DEFAULT 0);

CREATE TABLE conversation_turns (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role        TEXT NOT NULL,      -- 'user' | 'assistant'
    content     TEXT NOT NULL,
    created_at  TEXT NOT NULL
);

CREATE TABLE distraction_targets (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('android_package', 'web_domain')),
    value      TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, kind, value)
);

CREATE TABLE focus_events (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL,
    commitment_id TEXT NOT NULL REFERENCES commitments(id) ON DELETE CASCADE,
    outcome       TEXT NOT NULL
                  CHECK (outcome IN ('went_back', 'moved', 'snoozed', 'dismissed')),
    occurred_at   TEXT NOT NULL,
    created_at    TEXT NOT NULL
);

CREATE TABLE goal_logs (
    id         TEXT PRIMARY KEY,
    goal_id    TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL,
    amount     INTEGER NOT NULL CHECK (amount > 0),
    logged_at  TEXT NOT NULL
);

CREATE TABLE goals (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL,
    text          TEXT NOT NULL,
    target_count  INTEGER NOT NULL CHECK (target_count > 0),
    status        TEXT NOT NULL DEFAULT 'active',
    decision      TEXT,
    decision_week TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

CREATE TABLE google_calendar_tokens (
    user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    access_token   TEXT NOT NULL,
    refresh_token  TEXT,
    token_uri      TEXT NOT NULL DEFAULT 'https://oauth2.googleapis.com/token',
    client_id      TEXT NOT NULL,
    client_secret  TEXT NOT NULL,
    scopes         TEXT NOT NULL,
    expiry         TEXT,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);

CREATE TABLE reflections (
    id              TEXT PRIMARY KEY,
    user_id         TEXT,
    date            TEXT NOT NULL,
    content         TEXT NOT NULL,
    done_count      INTEGER NOT NULL,
    open_count      INTEGER NOT NULL,
    abandoned_count INTEGER NOT NULL,
    generated_at    TEXT NOT NULL,
    UNIQUE(user_id, date)
);

CREATE TABLE schema_migrations (
            version    TEXT PRIMARY KEY,
            applied_at TEXT NOT NULL
        );

CREATE TABLE usage_events (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL,
    client_event_id TEXT NOT NULL,
    type            TEXT NOT NULL,
    occurred_at     TEXT NOT NULL,
    properties      TEXT NOT NULL DEFAULT '{}',
    received_at     TEXT NOT NULL,
    UNIQUE (user_id, client_event_id)
);

CREATE TABLE users (
    id              TEXT PRIMARY KEY,
    google_id       TEXT NOT NULL UNIQUE,
    email           TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    picture         TEXT,
    created_at      TEXT NOT NULL,
    last_login_at   TEXT NOT NULL
);

CREATE INDEX idx_briefings_user_id ON briefings(user_id);

CREATE INDEX idx_commitments_user_id        ON commitments(user_id);

CREATE INDEX idx_conversation_turns_user
    ON conversation_turns(user_id, created_at);

CREATE INDEX idx_focus_events_user_block ON focus_events(user_id, commitment_id);

CREATE INDEX idx_goal_logs_goal_time ON goal_logs(goal_id, logged_at);

CREATE INDEX idx_goals_user_id ON goals(user_id);

CREATE INDEX idx_reflections_user_id ON reflections(user_id);

CREATE INDEX idx_usage_events_user_time ON usage_events(user_id, occurred_at);

CREATE INDEX idx_users_email ON users(email);

CREATE INDEX idx_users_google_id ON users(google_id);

