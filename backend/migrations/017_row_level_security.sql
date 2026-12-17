-- Migration 017 — Close the tables to Supabase's public API (ADR-0038)
--
-- Supabase serves every table in the public schema over its REST and
-- GraphQL APIs to the `anon` and `authenticated` roles. Hyperfocus never
-- uses those APIs: the FastAPI server is the only client, connecting as
-- the table owner. Row level security with NO policies denies every row
-- to every other role, so a leaked anon key reads nothing. The owner
-- bypasses RLS, so the server is unaffected.
--
-- On plain Postgres (local dev, CI) this is harmless.
--
-- Every new table needs its own ENABLE ROW LEVEL SECURITY line in the
-- migration that creates it.

ALTER TABLE schema_migrations      ENABLE ROW LEVEL SECURITY;
ALTER TABLE users                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE commitments            ENABLE ROW LEVEL SECURITY;
ALTER TABLE briefings              ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_calendar_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_turns     ENABLE ROW LEVEL SECURITY;
ALTER TABLE reflections            ENABLE ROW LEVEL SECURITY;
ALTER TABLE goals                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE goal_logs              ENABLE ROW LEVEL SECURITY;
ALTER TABLE distraction_targets    ENABLE ROW LEVEL SECURITY;
ALTER TABLE focus_events           ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_events           ENABLE ROW LEVEL SECURITY;

-- Belt and braces: drop any table grants the public API roles hold (they
-- only exist on Supabase, so check before revoking).
DO $$
DECLARE
    api_role TEXT;
BEGIN
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
            EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', api_role);
            EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', api_role);
        END IF;
    END LOOP;
END
$$;
