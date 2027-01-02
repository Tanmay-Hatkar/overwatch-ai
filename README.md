# Hyperfocus

A conversational AI that captures the commitments you make to yourself in natural language and surgically reminds you of them — so your plans don't die from neglect.

## Status

🚧 Personal-use MVP in active development: Android app + FastAPI backend.

## The problem

You write a to-do list in the morning. By 11am, you stop looking at it. By evening, you've forgotten half of it.

The problem isn't *planning* — it's *re-engagement*. Plans don't die from being unmade. They die from being forgotten.

## What this is

An app that holds you to one thing at a time: you say what you're doing now, and when you drift into a distracting app it brings your own words back. Around that sits a system that captures commitments you make in everyday conversation ("I'll start prep at 2:30", "10 applications this week") and follows up at exactly the times you said. Not a calendar. Not a to-do app. A memory layer over your stated commitments.

See [`docs/PRD.md`](docs/PRD.md) for the full product vision.

## Tech stack

- **Backend:** Python 3.12, FastAPI
- **Mobile app:** React Native + Expo (Android) — the only client
- **Database:** Postgres — Supabase in production, any local Postgres in dev and tests (ADR-0038)
- **LLM:** OpenAI → Groq → Ollama fallback chain

## Install on your phone

The installed app is called **Hyperfocus** (package `com.tanmayhatkar.hyperfocus`).
Every push to `main` builds the real Android app (native modules included,
pointed at the production backend) and publishes it here:

**https://github.com/Tanmay-Hatkar/overwatch-ai/releases/download/latest/hyperfocus.apk**

1. Open that link on the Android phone and download the APK.
2. Open it. When Android asks, allow your browser (or file manager) to
   **install unknown apps**, then tap **Install**.
3. Open Hyperfocus and sign in with Google (it opens the browser and comes back).
4. Grant what the app asks for: **notifications** and **alarms & reminders**,
   then turn on the **Hyperfocus distraction guard** accessibility service.
   If Android blocks it as a *restricted setting*, tap the locked guard once, then open
   **Settings → Apps → Hyperfocus → ⋮ → Allow restricted settings** and try again.
5. The guard card on the **Today** tab shows what the distraction popup still
   needs. Once it says **Guard ready**, tap **Test the guard**, then
   open an app from your list to see the popup.
6. Optional: star one task a day as **Today's must-do** to get louder nudges
   for it. If Settings shows *Let the last call fill the screen*, tap
   **Allow** so its late-day last call can take over the screen (Android 14+).

To use it: the app opens on **Focus**. Type the one thing you're doing now, pick
a time and press **Start**. If you open an app from your list, your own words
come back; choose **Go back** or **Take 5 minutes**. You get one
5-minute break per session. At the end it asks
"Did you do it?" and says how it went in one line. Chat opens from the bar at
the bottom of **Today**.

Later builds install over the old one from the same link, no uninstall
needed. The build is arm64 only and signed with a release key held in the
repo's Actions secrets (`.github/workflows/android-apk.yml`).

## Getting started

See [`docs/HANDBOOK.md`](docs/HANDBOOK.md) §6 for full setup. Short version:

```bash
# Backend (Python 3.12). Needs a Postgres: e.g.
#   docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=hyperfocus postgres:17
cd backend && python -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]" && cp .env.example .env   # fill in keys and DATABASE_URL
uvicorn app.main:app --reload --port 8000

# Mobile
cd mobile && npm ci
npx expo run:android
```

No Android build handy? Every PR (and `main`) gets a Vercel link to a
read-only web preview of the app with sample data (ADR-0030).

## Documentation

**Start here:** [`docs/HANDBOOK.md`](docs/HANDBOOK.md) — bird's-eye view, reading order, request walkthrough.

- [`docs/HANDBOOK.md`](docs/HANDBOOK.md) — One-page project map (read this first)
- [`docs/PRD.md`](docs/PRD.md) — Product Requirements Document
- [`docs/EDD.md`](docs/EDD.md) — Engineering Design Document
- [`docs/adr/`](docs/adr/) — Architectural Decision Records
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — How to work in this repo

## License

TBD
