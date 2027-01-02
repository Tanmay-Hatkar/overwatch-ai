"""
config.py — Application configuration loaded from environment variables.

Uses pydantic-settings to load .env + OS env vars into a type-checked
Settings object. Other modules import `settings` and reference fields
directly — no more scattered os.getenv() calls.

If a required variable is missing or malformed, the app fails fast at
import time with a clear validation error. This is better than crashing
mid-request later.
"""

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All app settings, loaded from .env and OS environment."""

    # =========================================================================
    # LLM providers — fallback chain: OpenAI -> Groq -> Ollama
    # =========================================================================
    openai_api_key: str = Field(default="", description="OpenAI API key (empty disables provider)")
    openai_model: str = Field(default="gpt-4.1-mini", description="OpenAI model identifier")

    groq_api_key: str = Field(default="", description="Groq API key (empty disables provider)")
    groq_model: str = Field(default="openai/gpt-oss-120b", description="Groq model identifier")
    # Reasoning models (gpt-oss) spend hidden reasoning tokens out of the same
    # max_tokens budget as the answer. At Groq's default effort the chat
    # prompt used ~500 reasoning tokens and returned an empty reply.
    groq_reasoning_effort: str = Field(
        default="low", description="reasoning_effort sent to Groq reasoning models ('' = omit)"
    )
    groq_reasoning_model_prefixes: str = Field(
        default="openai/gpt-oss",
        description="Comma-separated model-id prefixes that accept reasoning_effort",
    )

    ollama_base_url: str = Field(
        default="http://localhost:11434", description="Ollama HTTP base URL"
    )
    ollama_model: str = Field(default="llama3.2", description="Ollama model identifier")

    # =========================================================================
    # LLM behavior
    # =========================================================================
    llm_temperature: float = Field(
        default=0.7, description="Default temperature for creative tasks"
    )
    llm_intent_temperature: float = Field(
        default=0.0, description="Temperature for structured output"
    )
    llm_max_tokens: int = Field(default=500, description="Maximum tokens per response")
    # Rate limits (HTTP 429): Groq's free tier allows 8,000 tokens a minute,
    # and one chat message can make several large calls back to back. A 429
    # is retried after the wait the provider asks for, within a budget that
    # keeps the whole call well inside the mobile request's patience.
    llm_rate_limit_max_retries: int = Field(
        default=3, description="Retries of one provider call after HTTP 429"
    )
    llm_rate_limit_max_wait_seconds: float = Field(
        default=20.0, description="Total seconds one call may spend waiting out 429s"
    )
    llm_rate_limit_default_wait_seconds: float = Field(
        default=2.0, description="Wait after a 429 that names no reset time"
    )

    # =========================================================================
    # Alarms (ADR-0050), put away for now (ADR-0054)
    # =========================================================================
    alarms_enabled: bool = Field(
        default=False,
        description=(
            "Whether chat may make an alarm. Off: what would be one is saved as a "
            "reminder for that time. Alarms already saved can still be changed."
        ),
    )

    # =========================================================================
    # Stale-plan detection (ADR-0017)
    # =========================================================================
    stale_check_threshold_hours: int = Field(
        default=4,
        description=(
            "Hours of no activity on an open commitment before it qualifies "
            "for a one-time 'still the plan?' check-in"
        ),
    )
    stale_check_poll_interval_seconds: int = Field(
        default=900,
        description="How often the stale-check scheduler looks for dormant commitments to ask about",
    )

    # =========================================================================
    # Authentication (Google OAuth + JWT sessions)
    # =========================================================================
    google_client_id: str = Field(
        default="",
        description="Google OAuth 2.0 client ID (from GCP console)",
    )
    google_client_secret: str = Field(
        default="",
        description="Google OAuth 2.0 client secret (from GCP console, keep secret)",
    )
    session_secret: str = Field(
        default="",
        description="HS256 signing key for JWT session tokens (32+ random chars)",
    )
    session_max_age_days: int = Field(
        default=30,
        description="JWT expiry window. The app signs in again once its token expires.",
    )
    backend_url: str = Field(
        default="http://localhost:8000",
        description="Public URL of this backend (used to build the OAuth redirect_uri)",
    )
    environment: str = Field(
        default="development",
        description="One of: development | production. Drives cookie Secure flag, log format.",
    )

    # =========================================================================
    # Production hardening
    # =========================================================================
    # Comma-separated list of origins allowed to call the API (browser CORS).
    # The native app isn't subject to CORS; this only matters for running
    # the mobile app in a browser via `expo start --web` (Metro on :8081).
    cors_origins: str = Field(
        default="http://localhost:8081",
        description="Comma-separated origins allowed for CORS",
    )

    # Comma-separated email allowlist for sign-in. If non-empty, only these
    # Google accounts can sign up/in. Empty string (default) = open signup.
    # For a single-user private deploy, set this to your email only.
    allowed_google_emails: str = Field(
        default="",
        description="Comma-separated email allowlist for sign-in (empty = open)",
    )

    # Postgres connection URL (ADR-0038). Production points at Supabase's
    # session pooler; local dev and tests point at any Postgres 15+.
    # Empty = no database configured: the app refuses to start.
    database_url: str = Field(
        default="",
        description="postgresql:// URL of the app database (Supabase in production)",
    )
    database_pool_min_size: int = Field(
        default=1, description="Connections the pool keeps open while idle"
    )
    # Supabase's session pooler caps connections per project, so keep this small.
    database_pool_max_size: int = Field(
        default=5, description="Most connections the pool opens at once"
    )
    database_connect_timeout_seconds: float = Field(
        default=15.0,
        description="How long to wait for a database connection before failing the request",
    )

    # Log level: DEBUG | INFO | WARNING | ERROR. Defaults to INFO.
    log_level: str = Field(
        default="INFO",
        description="Python logging level",
    )

    # =========================================================================
    # Chat close/delete (ADR-0043)
    # =========================================================================
    # Upper bound on how many commitments one chat message may close, so a
    # misread "clear it all" can't wipe a whole list in one turn.
    chat_max_close_targets: int = Field(
        default=10, description="Most commitments one chat message can close/delete"
    )

    # =========================================================================
    # Weekly rate goals (ADR-0026)
    # =========================================================================
    goal_max_target: int = Field(default=100, description="Largest weekly target a goal can have")
    goal_max_log_amount: int = Field(default=50, description="Largest single progress log")
    # With this many days left in the week (Fri = 3, counting today), a goal
    # that isn't met gets the one end-of-week check-in (PRD §4.5).
    goal_check_in_days_left: int = Field(
        default=3, description="Days-left threshold for the end-of-week goal check-in"
    )

    # =========================================================================
    # Day planner (ADR-0040)
    # =========================================================================
    day_plan_max_blocks: int = Field(default=30, description="Most blocks in one day plan")
    # A whole day of blocks, each with a reminder line, runs past the
    # default 500-token budget.
    day_plan_max_tokens: int = Field(
        default=2000, description="Token budget for the planning LLM call"
    )
    day_plan_default_end_hour: int = Field(
        default=22, description="Local hour the planner aims to finish by unless told otherwise"
    )
    # Plans start on a round number: now rounded up to the next N minutes.
    day_plan_start_round_minutes: int = Field(
        default=5, description="Round the plan's earliest start up to this many minutes"
    )
    # A plan can be for today or any day the user names, up to a year out;
    # "plan my day" with no day named late in the evening means tomorrow.
    day_plan_max_days_ahead: int = Field(
        default=366, description="Furthest day ahead (in days) the planner will plan"
    )
    day_plan_evening_hour: int = Field(
        default=20,
        description="From this local hour on, a plan with no day named is for tomorrow",
    )
    day_plan_wake_hour: int = Field(
        default=7,
        description="Local hour a future day's plan starts at unless the user says otherwise",
    )

    # =========================================================================
    # Commitment kinds (ADR-0041): default lengths when a timed item has none
    # =========================================================================
    kind_meeting_default_minutes: int = Field(
        default=30, description="Length given to a timed meeting with no length stated"
    )
    kind_event_default_minutes: int = Field(
        default=60, description="Length given to a timed event with no length stated"
    )
    kind_focus_default_minutes: int = Field(
        default=60, description="Length given to a timed focus block with no length stated"
    )

    # =========================================================================
    # Focus rules (ADR-0029)
    # =========================================================================
    focus_max_targets: int = Field(
        default=200, description="Most distraction targets (apps + sites) one user can keep"
    )
    # A focus event's occurred_at may run this far ahead of the server clock
    # (device clock skew) before it's rejected as not-yet-happened.
    focus_event_max_future_skew_minutes: int = Field(
        default=10, description="Allowed device clock skew for a focus event's timestamp"
    )

    # =========================================================================
    # Google Calendar connect from the mobile app (ADR-0031)
    # =========================================================================
    # The signed `state` handed to Google names the user who started the
    # connect. It expires quickly: the consent screen is a few taps.
    calendar_connect_state_ttl_minutes: int = Field(
        default=10, description="Lifetime of the signed calendar-connect OAuth state"
    )
    google_http_timeout_seconds: int = Field(
        default=10, description="Timeout for calls to Google's OAuth token/revoke endpoints"
    )

    # =========================================================================
    # Follow-ups (ADR-0049)
    # =========================================================================
    follow_up_ask_after: int = Field(
        default=3, description="Finished follow-ups with no reply before asking whether to go on"
    )

    # =========================================================================
    # Private usage log (ADR-0036)
    # =========================================================================
    # The global on/off switch. Even when on, only the owner account
    # (USAGE_REPORT_EMAIL) is logged; unset email means nobody is. Off (or
    # any other account): ingest stores nothing and tells the app to stop
    # collecting (and drop what it queued). Reading already stored events
    # and summaries still works.
    usage_log_enabled: bool = Field(
        default=True, description="Record app usage events sent by the mobile app"
    )
    # A long random string that lets a script read the owner's usage log
    # (USAGE_REPORT_EMAIL) without a phone session. Empty disables it; the
    # owner's own session token always works too.
    usage_report_token: str = Field(
        default="", description="Bearer token for reading the owner's usage log from a script"
    )
    usage_report_email: str = Field(
        default="",
        description="The owner: the only account whose usage is logged and the report token reads",
    )
    usage_ingest_max_batch: int = Field(default=200, description="Most events in one upload")
    usage_event_max_properties: int = Field(default=16, description="Most properties per event")
    usage_property_max_length: int = Field(
        default=120, description="Longest string property value (ids, packages, screen names)"
    )
    # Error detail (message, stack) is allowed to run longer than other text.
    usage_error_detail_max_length: int = Field(
        default=4000, description="Longest error message or stack trace property"
    )
    usage_event_max_future_skew_minutes: int = Field(
        default=10, description="Allowed device clock skew for a usage event's timestamp"
    )
    usage_event_max_age_days: int = Field(
        default=30, description="Oldest event an upload may carry (offline queues drain late)"
    )
    usage_query_max_days: int = Field(default=31, description="Longest date range one read covers")
    usage_query_max_events: int = Field(
        default=20000, description="Most raw events one read returns"
    )
    usage_summary_top_n: int = Field(default=10, description="Rows in 'top distractors' lists")

    # =========================================================================
    # Loader config
    # =========================================================================
    # env_file: load from backend/.env (relative to where uvicorn runs)
    # extra="ignore": ignore unrecognized env vars (don't crash on stray ones)
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,  # OPENAI_API_KEY in env -> openai_api_key in Python
    )


# Singleton instance. Import this everywhere: `from app.config import settings`
settings = Settings()


def cors_origin_list() -> list[str]:
    """
    Parse settings.cors_origins (comma-separated) into a clean list.

    Trims whitespace, drops empty entries. Returns the list FastAPI's
    CORSMiddleware expects in `allow_origins`.
    """
    return [o.strip() for o in settings.cors_origins.split(",") if o.strip()]


def allowed_google_email_list() -> list[str]:
    """
    Parse settings.allowed_google_emails (comma-separated, lowercased).

    Empty list means "no allowlist" — anyone with a Google account can sign in.
    Non-empty list means "only these exact emails can sign in."
    """
    return [e.strip().lower() for e in settings.allowed_google_emails.split(",") if e.strip()]


def is_email_allowed(email: str) -> bool:
    """
    Check whether the given email is permitted to sign in.

    Returns True when:
      - The allowlist is empty (open signup), OR
      - The (lowercased) email matches an entry in the allowlist.
    """
    allowlist = allowed_google_email_list()
    if not allowlist:
        return True
    return email.lower() in allowlist
