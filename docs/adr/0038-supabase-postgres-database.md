# 0038: Move the database from SQLite to Supabase Postgres

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Tanmay Hatkar

## Context

The backend kept everything in one SQLite file on a Railway volume. That was
never a recorded decision. It was the zero-setup default from the personal
prototype, and the code expected a later move (the old `database.py`:
"Switching to Postgres later will mean changing this file"; migration 004:
"The Postgres migration (when we get there) can tighten it").

The owner asked for Supabase: "We should use Supabase. Why are we still using
SQLite". Part of the reason is the private usage log (ADR-0036). The owner
wants their real usage and errors to be queryable straight from the
database, rather than pasted into a chat: "if I see some issue I don't want
to paste stuff here and show it to you. You can directly look at it from the
database." With SQLite, reading the data means shelling into the Railway
container. A hosted Postgres can be queried from the Supabase dashboard, or
with a connection string from anywhere.

The plan that was accepted:

- keep the FastAPI server and Google sign-in as they are
- use Supabase only as the Postgres database
- carry the existing data across
- confirm with the owner just before switching the live server over

A Supabase project already existed (`fgnymdrzyzgnoradklae`, us-west-2). It
held a few empty tables left by an older Overwatch prototype.

## Decision

1. **Postgres via Supabase, and only the database.** Supabase Auth, the
   Supabase client SDK, the REST/GraphQL APIs and Realtime are not used. The
   FastAPI server is still the only thing that talks to the database. Google
   sign-in and our JWT sessions (ADR-0009) don't change.
2. **psycopg 3 with a small connection pool** (`psycopg_pool`). One pool per
   process, configured by `DATABASE_URL` and `DATABASE_POOL_*` in
   `config.py`. Every connection uses `TimeZone=UTC` and dict rows.
   Server-side prepared statements are turned off. The app needs a
   session (direct or session-pooler) connection, not Supabase's
   transaction-mode pooler: migrations hold a session-level advisory lock
   across transactions. Routes still get one
   connection per request through `get_db`. The stale-check scheduler and
   scripts borrow one through `database.connection()`.
3. **Production connects through Supabase's session pooler (IPv4) as its own
   login role, `hyperfocus_app`.** It doesn't use `postgres`. The app role
   creates and owns the app's tables. `scripts/supabase_setup.sql` holds the
   one-time setup that needs `postgres`: it grants schema access, makes
   `postgres` a member of the app role (so the dashboard can read the
   tables), and drops the empty legacy tables.
4. **Real Postgres types.**
   - Ids are `UUID`. Instants are `TIMESTAMPTZ` (stored as UTC). Calendar
     days are `DATE`. `focus` is `BOOLEAN`. Usage-event properties are
     `JSONB`, so `properties->>'screen'` works in SQL.
   - Every `user_id` is `NOT NULL` with a foreign key to `users`
     (`ON DELETE CASCADE`). The SQLite schema couldn't add that to existing
     tables (migration 004). The Postgres schema is built empty, and the
     data is copied in afterwards.
   - `conversation_turns.seq` (an identity column) replaces SQLite's implicit
     `rowid` as the insertion order.
5. **The same 16 migrations, rewritten in Postgres dialect.** The hand-rolled
   runner stays. Each file runs in one transaction; Postgres DDL is
   transactional, so a failed migration leaves nothing half built. A
   session advisory lock serializes runners during a rolling deploy.
   Migration 017 turns on row level security, with no policies, on every
   table. It also revokes anything `anon` and `authenticated` hold, so a
   leaked Supabase anon key reads nothing. The owning role bypasses RLS.
   **Every future table needs its own `ENABLE ROW LEVEL SECURITY`.**
6. **Tests run against real Postgres.** The in-memory SQLite fixture is gone.
   `TEST_DATABASE_URL` points at a throwaway database: a `postgres:17`
   service container in CI, or any local Postgres. The suite rebuilds the
   schema from the migrations once per run and truncates every table before
   each test. It refuses any database whose name lacks `test`.
7. **A one-shot, idempotent copy of the old data.**
   `scripts/copy_sqlite_to_postgres.py` reads the SQLite file read-only and
   upserts every row by primary key, keeping ids and relationships. In one
   transaction it verifies row counts and that every source id is present,
   and rolls back on any mismatch. `--mirror` also removes rows that SQLite
   no longer has. Use it only for the final copy before cutover.

## Alternatives considered

- **Stay on SQLite.** Rejected. The owner asked for Supabase. Reading
  production data means `railway ssh` into the container. The data lives on
  one volume with no managed backups. SQLite also needed WAL and busy-timeout
  workarounds for concurrent requests.
- **Railway's own Postgres plugin.** Rejected. The owner chose Supabase and
  the project already existed. Supabase's dashboard (table editor, SQL
  editor) is the "look at it directly" surface they asked for.
- **Supabase Auth and the client SDK in the app.** Out of scope. It would
  replace working Google sign-in and JWT sessions and move business logic
  into the client, for no gain to the problem at hand.
- **Keep timestamps as ISO text.** Rejected. It would have been the smallest
  diff, but it keeps string comparison of times (the old `goal_repository`
  had to pad microseconds to make that sort correctly). The dashboard and
  plain SQL also couldn't do date arithmetic on the columns.
- **SQLAlchemy / Alembic.** Not needed. Repositories already own small,
  explicit SQL, and the hand-rolled runner works. ADR-0001's "functions where
  they help" applies.
- **testcontainers for tests.** Rejected. It needs Docker on every machine.
  A `TEST_DATABASE_URL` works with a CI service container, local Docker, or
  a native Postgres.

## Consequences

### Positive

- The owner, and anyone they hand a connection string to, can query real
  usage, errors and plans from the Supabase dashboard. ADR-0036's goal no
  longer depends on the report endpoint.
- Real types, foreign keys and `NOT NULL` owners are enforced by the
  database, not only by convention.
- Managed backups, and no single-volume or single-container lock-in.
- Tests exercise the production dialect, so a query that only works on
  SQLite can no longer pass CI.

### Negative

- The API now returns instants in UTC (`...Z`) instead of echoing the offset
  they were saved with. The app parses every timestamp as an instant
  (`new Date`, `Date.parse`), so nothing it shows changes. Any future client
  must do the same.
- Running the backend or its tests now needs a reachable Postgres. A plain
  `pytest` no longer works with zero setup.
- One more external dependency in the request path, with network latency
  between Railway and Supabase (us-west-2). The pool keeps connections warm.
- Supabase's session pooler caps connections per project. The pool is kept
  small (default 5).
- Cutover needs a short write freeze: re-copy with `--mirror`, set
  `DATABASE_URL` on Railway, then deploy. `docs/DEPLOYMENT.md` §12 has the
  steps. The SQLite file and volume stay untouched as a rollback path.

## References

- `backend/app/database.py`, `backend/app/migrations.py`, `backend/migrations/`
- `backend/scripts/copy_sqlite_to_postgres.py`, `backend/scripts/supabase_setup.sql`
- `docs/DEPLOYMENT.md` §3.3, §12
- ADR-0013 (multi-tenancy; the nullable `user_id` it accepted), ADR-0036 (usage log)
- [psycopg 3 connection pools](https://www.psycopg.org/psycopg3/docs/advanced/pool.html)
- [Supabase: connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres)
