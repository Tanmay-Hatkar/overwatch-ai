# 0037: Rename the product from Overwatch to Hyperfocus

- **Status:** Accepted
- **Date:** 2026-12-16
- **Deciders:** Tanmay Hatkar

## Context

"Overwatch" is a Blizzard trademark. The Android app already ships as Hyperfocus (`com.tanmayhatkar.hyperfocus`, PR #38), but docs, LLM prompts, the backend app title and log lines still said Overwatch.

## Decision

Hyperfocus is the product name everywhere a person or the LLM reads it: README, PRD/EDD/HANDBOOK/DEPLOYMENT, CONTRIBUTING, CLAUDE.md, LLM system prompts, the FastAPI title, log strings and code comments.

Internal identifiers keep their old names: the GitHub repo `overwatch-ai`, the Railway service and hostname, the SQLite file `overwatch.db`, the `overwatch-backend` Python project name, SharedPreferences/file names on device, the OAuth state audience, and the `OVERWATCH_*` env vars of `scripts/usage_summary.py`. Historical ADR bodies are not edited.

## Alternatives considered

- **Rename internal identifiers too** — rejected for now: renaming the DB file, device prefs or hostname breaks existing data and installs for no user-visible gain.

## Consequences

### Positive

- No user-facing trademark name; one consistent product name.

### Negative

- Internal identifiers and old ADRs still say Overwatch; a later migration could rename the hostname, repo and env vars.
