# Hyperfocus — Deployment Runbook

**Status:** Active. Single-user private deploy (email-whitelist gated).
**Stack:** Railway (backend) + Supabase (Postgres database, ADR-0038) + the Android app in `mobile/` (ADR-0024).
**Target time:** ~3-4 hours end-to-end the first time.

This runbook is the source of truth for "how is Hyperfocus deployed." If you ever forget how a wire is connected, look here first.

---

## 0. The end state

```
   Hyperfocus Android app (mobile/, Expo build)
                  │   Authorization: Bearer <jwt>
                  ▼
   https://overwatch-ai-production.up.railway.app   (Railway — backend)
                  │
        ┌─────────┼─────────────────┐
        ▼         ▼                 ▼
     LLM APIs  Google OAuth   Postgres on Supabase
                              (session pooler, role hyperfocus_app)
```

One running service. One Postgres database. Reminders fire on the phone, not the server.

---

## 1. Prerequisites

Before starting, make sure you have:

- [ ] **GitHub repo** for Hyperfocus (already done — `Tanmay-Hatkar/overwatch-ai`)
- [ ] **Google Cloud Console** project with OAuth Client ID + Secret (already done — you have `credentials.json`)
- [ ] **Groq account** at https://console.groq.com (free) → generate an API key
- [ ] **Railway account** at https://railway.com → sign in with GitHub (recommended)
- [ ] **Supabase project** at https://supabase.com (Hyperfocus uses `fgnymdrzyzgnoradklae`, us-west-2)

If any are missing, stop and create them before proceeding.

---

## 2. Pre-deploy local check

Confirm the latest production-readiness code passes tests on your machine:

```bash
cd backend && pip install -e ".[dev]" && python -m pytest -q   # needs TEST_DATABASE_URL, see HANDBOOK §6
cd ../mobile && npm ci && npm test && npm run lint
```

Everything should pass (the same checks CI runs).

---

## 3. Deploy the backend to Railway

### 3.1 Create the project

1. Go to https://railway.com → **+ New Project** → **Deploy from GitHub repo**
2. Authorize Railway to read the `overwatch-ai` repo
3. Select the repo. Railway will autodetect the Python project.
4. **Set the root directory to `backend`** in the service settings (top-right gear icon → Settings → Source → Root Directory). This tells Railway to build from `backend/` not the repo root.

### 3.2 Set up the Supabase database (ADR-0038)

Supabase is only the database. The backend connects to it directly, and
Supabase Auth and its REST API are not used.

1. In the Supabase **SQL editor**, create the app's own login role once, with a
   long random password (it only ever goes into `DATABASE_URL`):
   ```sql
   CREATE ROLE hyperfocus_app LOGIN PASSWORD '<long random password>';
   ```
2. Run `backend/scripts/supabase_setup.sql` in the SQL editor (safe to re-run).
   It lets `hyperfocus_app` create its tables, lets the dashboard read them,
   and drops the empty tables an older prototype left behind.
3. Build the connection string from **Connect → Session pooler** (IPv4; port
   5432), with the user `hyperfocus_app.<project-ref>`, that password, and
   `?sslmode=require` at the end:
   ```
   postgresql://hyperfocus_app.<project-ref>:<password>@aws-1-us-west-2.pooler.supabase.com:5432/postgres?sslmode=require
   ```

The backend applies its migrations as `hyperfocus_app` on startup, so the
tables belong to it. Migration 017 turns on row level security with no
policies, so Supabase's public API (`anon` / `authenticated`) can read
nothing.

To look at the data, use the Supabase dashboard's **Table editor** or **SQL
editor**, for example
`SELECT type, occurred_at, properties FROM usage_events ORDER BY occurred_at DESC LIMIT 50;`.

### 3.3 Configure environment variables

Click **Variables** and add each of these (raw values, no quotes):

```
# Auth (from your existing credentials.json + a fresh secret)
SESSION_SECRET=<run: python -c "import secrets; print(secrets.token_urlsafe(48))">
GOOGLE_CLIENT_ID=<from credentials.json>
GOOGLE_CLIENT_SECRET=<from credentials.json>
ALLOWED_GOOGLE_EMAILS=tanmay.hats@gmail.com

# LLM (Groq is free; OpenAI optional)
GROQ_API_KEY=<from console.groq.com>
OPENAI_API_KEY=<optional, set a $5 cap in OpenAI dashboard if used>

# Production toggles
ENVIRONMENT=production
LOG_LEVEL=INFO

# Database (§3.2). Keep the pool small: the session pooler caps connections.
DATABASE_URL=postgresql://hyperfocus_app.<project-ref>:<password>@<pooler-host>:5432/postgres?sslmode=require
DATABASE_POOL_MAX_SIZE=5

# Private usage log (ADR-0036). Only USAGE_REPORT_EMAIL is logged; unset = nobody.
USAGE_LOG_ENABLED=true
USAGE_REPORT_TOKEN=<run: python -c "import secrets; print(secrets.token_urlsafe(48))">
USAGE_REPORT_EMAIL=<the Google account you sign in with>

# URLs — fill these in AFTER first deploy generates them (see section 3.5)
BACKEND_URL=<https://...up.railway.app, fill in section 3.5>
# CORS_ORIGINS is not needed in production: the native app isn't subject to CORS.
```

### 3.4 First deploy

1. Railway will start building automatically the first time you connect the repo. Watch the build logs — first build takes ~3-5 minutes.
2. If the build fails: re-read the error. Most common: wrong root directory (verify "backend" is set in Settings → Source).
   Railway builds with Nixpacks. Because `backend/uv.lock` exists, it installs with uv; `backend/nixpacks.toml` pins the uv version and installs into `/opt/venv`, the virtualenv on the start command's PATH.
3. Once deployed, the **Deploy logs** should end with something like `INFO: Uvicorn running on http://0.0.0.0:XXXX`.

### 3.5 Generate the public URL + plug it back in

1. Click **Settings** → **Networking** → **Generate Domain**. Railway gives you something like `overwatch-production-abc123.up.railway.app`.
2. Copy that URL.
3. Go back to **Variables** and set:
   ```
   BACKEND_URL=https://overwatch-production-abc123.up.railway.app
   ```
4. Railway will redeploy automatically.
5. Hit `https://<your-railway-url>/health` in a browser. Should see `{"status":"ok"}`.

If you see `{"status":"ok"}`, **the backend is live.**

---

## 4. Point the app at the backend

Set `expo.extra.apiBaseUrl` in `mobile/app.json` to the Railway URL from §3.5, then build the app (`cd mobile && npx expo run:android`, or an EAS build). The app reads this at build time.

---

## 5. Update Google Cloud OAuth redirect URI

This is **the most common deploy bug.** The OAuth callback URL must EXACTLY match what's registered in GCP.

1. Go to https://console.cloud.google.com/apis/credentials
2. Click your OAuth 2.0 Client ID (the same one in `credentials.json`)
3. Under **Authorized redirect URIs**, click **+ ADD URI** and add:
   ```
   https://<your-railway-url>/auth/google/callback
   ```
   Example: `https://overwatch-production-abc123.up.railway.app/auth/google/callback`
4. Click **Save**.

Keep the existing `http://localhost:8000/auth/google/callback` entry too so local dev still works.

For **Connect Google Calendar** (Settings in the app, ADR-0031), also add the calendar callback:
```
https://<your-railway-url>/calendar/connect/google/callback
http://localhost:8000/calendar/connect/google/callback
```
and enable the **Google Calendar API** for the project. While the OAuth consent screen is in
Testing mode, the `calendar.readonly` scope works for listed test users without verification.

---

## 6. Smoke test

1. Open the Hyperfocus app on your phone
2. Tap **Sign in with Google** → the system browser opens Google's consent screen
3. After consenting, the browser hands back to the app (`hyperfocus://auth`) and you land on the Todos screen
4. In chat, type "remind me to test the deploy in 2 minutes"
5. Close the app. Within ~2 minutes you should get the reminder notification (scheduled on the device). Ignore it, and it should escalate to the full-screen ring.

**If anything breaks here, see §8 Troubleshooting.**

---

## 6a. Pull a day's usage summary (ADR-0036)

The app uploads usage events and errors to the backend while
`USAGE_LOG_ENABLED=true` (the default), and only for the owner account set
in `USAGE_REPORT_EMAIL`. With that unset nothing is collected; any other
account that signs in is told the log is off and nothing it sends is stored.
To read them from a laptop:

1. On Railway, set `USAGE_REPORT_EMAIL` (the Google account you sign in to
   the app with) and `USAGE_REPORT_TOKEN` (a long random string, see §3.3),
   and let it redeploy. That account must have signed in to the app at least
   once.
2. From `backend/` (needs `requests`, already a backend dependency):

   ```bash
   export OVERWATCH_API_BASE_URL=https://<your-backend>.up.railway.app
   export OVERWATCH_USAGE_TOKEN=<the USAGE_REPORT_TOKEN value>
   export OVERWATCH_TIMEZONE=America/Toronto   # where your day starts; default UTC

   python scripts/usage_summary.py                       # today, readable
   python scripts/usage_summary.py --day 2026-12-15      # one day
   python scripts/usage_summary.py --days 7 --json > week.json   # weekly review
   python scripts/usage_summary.py --day 2026-12-15 --raw        # raw events
   ```

   Or directly:
   `curl -H "Authorization: Bearer $OVERWATCH_USAGE_TOKEN" "$OVERWATCH_API_BASE_URL/usage/summary?day=2026-12-15&timezone=America/Toronto"`.

The token reads only that one account's usage log; it can't call any other
endpoint. To stop collecting, set `USAGE_LOG_ENABLED=false`: the server stores
nothing more and the app drops its queue the next time it uploads or starts.

## 7. Re-deploy procedure (for future updates)

Railway auto-deploys the backend on every push to `main`. App changes need a new build (`npx expo run:android` or EAS). The loop is:

```powershell
# Make changes locally
cd c:\Tanmay\Self-Study\overwatch
# ... edit files ...

# Verify tests pass
cd backend && python -m pytest -q

# Commit and push
cd ..
git add .
git commit -m "feat: <what you changed>"
git push

# Railway builds automatically — watch its dashboard for a green check.
```

A failed deploy can leave the API down: Railway may already have stopped the
previous deployment, so requests return 502. Roll back first by redeploying the
last good deployment's commit (`railway redeploy --commit <sha>`), then fix the
bug and push again.

---

## 8. Troubleshooting

### Backend: 500 on every request

- Check Railway **Deploy logs** for a Python traceback
- Most common: missing env var (a Pydantic Settings validation error appears at startup)
- `DATABASE_URL is not set` or a `PoolTimeout` at startup: `DATABASE_URL` is missing, or Supabase can't be reached with it (wrong password, host or port; see §3.2)
- Verify SESSION_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET are all set

### Deploy fails its healthcheck with `uvicorn: command not found`

The dependencies were installed somewhere other than `/opt/venv`, so the start
command can't find them. `backend/nixpacks.toml` sets the install command to
`uv sync` into `/opt/venv` and doesn't rely on Nixpacks' default build
variables, which arrive empty on Railway. If you change the build, keep that
install target. Upgrade uv by changing the version pinned in that file.

### Sign-in: redirect_uri_mismatch

- Google's error page says `Error 400: redirect_uri_mismatch`
- The URL Google saw doesn't match any URI registered in GCP
- Copy the exact "Request details" URL Google shows and add it as an Authorized redirect URI in GCP

### Sign-in: the app shows `email_not_allowed`

- The email you used isn't in `ALLOWED_GOOGLE_EMAILS`
- Either add it (in Railway env vars), or sign in with the right account

### Reminders don't arrive

- Reminders are scheduled **on the phone** (expo-notifications), not by the server
- Check Android notification permission for Hyperfocus, and "Alarms & reminders" (exact alarms) permission
- Battery optimisation can delay notifications: set Hyperfocus to "Unrestricted"
- Reopen the app once: it reconciles scheduled reminders against the current commitment list

### Calendar events not showing

- Connect it in the app: tap your avatar → **Settings** → **Connect Google Calendar** (ADR-0031)
- `redirect_uri_mismatch` on Google's screen, or "Google didn't accept the connection" (`exchange_failed`): the calendar callback URI isn't registered in GCP (§5)
- "Calendar access was left unticked" (`scope_denied`): the calendar checkbox was left unticked on Google's consent screen
- Events show on the Today timeline only for the current local day; the morning briefing doesn't use them yet (ADR-0011)

### Database errors in Railway logs

- `PoolTimeout` / "couldn't get a connection": Supabase is unreachable or the
  pooler's connection limit is reached. Check the project is not paused (free
  projects pause after a week idle) and that `DATABASE_POOL_MAX_SIZE` is small
- `permission denied for table ...`: the server is connecting as a role that
  doesn't own the tables. `DATABASE_URL` must use `hyperfocus_app`

### Railway free credits used up

- Railway Hobby plan is $5/mo + usage above $5
- If your bill creeps past $5, check the Metrics tab — usually it's memory
- For a single-user app, memory should stay under 200MB easily

---

## 9. Cost monitoring checklist

- [ ] Set OpenAI dashboard monthly budget cap to $5 (https://platform.openai.com/account/limits)
- [ ] Enable Railway billing alerts (Settings → Notifications → Usage limits)
- [ ] Quarterly: check GCP Console for any unexpected API usage spikes

---

## 10. Tearing it down (if you ever want to)

If you stop using Hyperfocus:

1. **Railway:** Settings → Danger → Delete Service. The old SQLite volume goes with it.
2. **Supabase:** export what you want to keep (Database → Backups, or `pg_dump`), then pause or delete the project.
3. **GCP:** Remove the Authorized redirect URIs (optional but tidy).
4. **Groq:** No action needed — free tier auto-expires unused keys.

---

## 12. Cutover from SQLite to Supabase (ADR-0038)

The one-time switch of the live server from the SQLite volume to Supabase.
Until this is done, production keeps running the SQLite code. Merging the
Postgres code before `DATABASE_URL` is set makes the new deploy fail its
health check (Railway keeps the old one running), so set the variable before
merging.

Already done ahead of time: the Supabase setup (§3.2), and a rehearsal copy
of the production data into Supabase, verified table by table.

1. **Freeze.** Don't use the app from here until step 5. Writes made to
   SQLite after the next step would not be copied.
2. **Final copy.** Take a fresh read-only snapshot of `/data/overwatch.db`
   (the volume and the file are never modified). For example, through
   `railway ssh`, run SQLite's backup API to a file in `/tmp` and stream it
   back base64-encoded. Then, from `backend/`:
   ```bash
   DATABASE_URL='<the §3.2 URL>' python scripts/copy_sqlite_to_postgres.py --mirror /path/to/snapshot.db
   ```
   `--mirror` makes Supabase an exact copy (it also removes anything left over
   from the rehearsal). The script prints per-table counts and commits only
   if every table matches.
3. **Set `DATABASE_URL`** (and `DATABASE_POOL_MAX_SIZE=5`) on the Railway
   service. This alone changes nothing: the running SQLite code ignores it.
   Leave `DATABASE_PATH` and the volume in place as the rollback path.
4. **Merge the PR.** Railway deploys the Postgres code. Startup applies no
   migrations (the copy already did) and connects to Supabase.
5. **Verify:**
   - `GET /health` returns `{"status":"ok"}`, and the deploy logs show no
     database errors
   - in the app: the plans, goals and chat history from before are there
   - make one real change (add a plan) and see it in the Supabase table
     editor
6. **Rollback** (if step 4 or 5 fails): redeploy the previous Railway deployment.
   It still reads the untouched SQLite file. Any writes made to Postgres in
   the meantime stay in Supabase.

After a few days of normal use, remove `DATABASE_PATH` and, once you're sure,
the Railway volume.

---

## 11. References

- [Railway docs — Python deploys](https://docs.railway.com/guides/python)
- [Google OAuth — Authorized redirect URIs](https://developers.google.com/identity/protocols/oauth2/web-server#redirect_uri)
- ADR-0009 — auth design; ADR-0024 — mobile-only client (bearer auth)
- ADR-0010 (on `feature/slice-12-multi-tenancy` branch) — multi-tenancy design
- ADR-0038 — Supabase Postgres database
- `docs/HANDBOOK.md` — project bird's-eye view
