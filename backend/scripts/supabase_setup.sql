-- supabase_setup.sql — One-time setup of the Supabase project, run as `postgres`
-- (Supabase SQL editor, or the Management API's database/query endpoint). ADR-0038.
--
-- Not a migration: it needs privileges the app's own login role doesn't have.
-- Safe to re-run.
--
-- Before running: create the app's login role once in the SQL editor, with a
-- long random password that only ever goes into DATABASE_URL:
--     CREATE ROLE hyperfocus_app LOGIN PASSWORD '...';
--
-- What this does:
--   1. Lets hyperfocus_app create (and so own) the app's tables in `public`.
--      The migrations then run as hyperfocus_app; as the owner it bypasses the
--      row level security that migration 017 turns on for everyone else.
--   2. Makes `postgres` a member of hyperfocus_app, so the dashboard's table
--      editor and SQL editor can read the app's tables.
--   3. Drops the empty tables an older Overwatch prototype left in `public`.
--      Refuses (and changes nothing) if any of them holds a row.

BEGIN;

GRANT USAGE, CREATE ON SCHEMA public TO hyperfocus_app;
GRANT hyperfocus_app TO postgres;

DO $$
DECLARE
    legacy TEXT;
    row_count BIGINT;
BEGIN
    FOREACH legacy IN ARRAY ARRAY['checkins', 'daily_intentions', 'daily_schedule',
                                  'morning_briefs', 'todos'] LOOP
        IF to_regclass(format('public.%I', legacy)) IS NOT NULL THEN
            EXECUTE format('SELECT COUNT(*) FROM public.%I', legacy) INTO row_count;
            IF row_count > 0 THEN
                RAISE EXCEPTION 'legacy table % has % rows; not dropping', legacy, row_count;
            END IF;
            EXECUTE format('DROP TABLE public.%I CASCADE', legacy);
            RAISE NOTICE 'dropped empty legacy table %', legacy;
        END IF;
    END LOOP;
END
$$;

COMMIT;
