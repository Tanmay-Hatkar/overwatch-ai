"""
usage.py — Pydantic schemas for the private usage log (ADR-0036).

The mobile app records what the developer does with it (opens, screens,
blocks, nudges, reminders, onboarding, permissions) and what goes wrong
(exceptions, failed API calls, native module failures), and uploads them
in batches. This module defines:

  UsageEventType     - every event name the server accepts
  UsageEventIn       - one event as uploaded (validated one by one)
  UsageBatchIn       - what POST /usage/events accepts
  UsageIngestResponse, UsageSettingsResponse
  UsageEventOut, UsageEventsResponse        - raw events for a date range
  UsageDaySummary (+ parts)                 - one day, aggregated

Privacy is structural: properties are a flat object of short scalars, and
keys that would carry chat or plan text are rejected outright. Package
names and site domains of detected distractions are allowed.
"""

import re
from datetime import date, datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.config import settings

PropertyValue = str | int | float | bool | None

# Client event ids: a UUID or similar opaque token from the phone.
_CLIENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
# Property keys: short snake_case.
_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")

# Keys that would carry what the user typed or what a plan says. Rejected on
# every event, so text can't slip in under an innocent event type.
FORBIDDEN_PROPERTY_KEYS = frozenset(
    {
        "text",
        "title",
        "body",
        "content",
        "phrase",
        "reminder_phrase",
        "reply",
        "prompt",
        "query",
        "input",
        "draft",
        "url",
        "note",
    }
)

# Long-form error detail, allowed only on error events.
ERROR_DETAIL_KEYS = frozenset({"message", "stack"})


class UsageEventType(str, Enum):
    """Every usage event the app may send. Unknown types are rejected."""

    # App lifecycle and navigation
    APP_OPENED = "app_opened"  # {source: launch|foreground}
    APP_BACKGROUNDED = "app_backgrounded"
    SCREEN_VIEWED = "screen_viewed"  # {screen}
    # Timed blocks (ADR-0027)
    BLOCK_STARTED = "block_started"  # {block_id, duration_minutes, focus}
    BLOCK_ENDED = "block_ended"  # {block_id, done}
    BLOCK_COMPLETED = "block_completed"  # {block_id, source}
    BLOCK_MOVED = "block_moved"  # {block_id, minutes, source}
    BLOCK_SKIPPED = "block_skipped"  # {block_id, reason}
    BLOCK_EDITED = "block_edited"  # {block_id, fields}
    # Distraction guard (ADR-0034)
    DISTRACTION_DETECTED = "distraction_detected"  # {block_id, package|domain, nudged}
    NUDGE_SHOWN = "nudge_shown"  # {block_id, package, can_snooze}
    NUDGE_BLOCKED = "nudge_blocked"  # {block_id, package}; the phone kept it off screen (ADR-0047)
    NUDGE_RESPONSE = "nudge_response"  # {block_id, package, response, response_ms}
    # Plans and chat
    PLAN_CREATED = "plan_created"  # {commitment_id, source, timed, focus, duration_minutes}
    PLAN_CHANGED = "plan_changed"  # {commitment_id, source, fields}
    PLAN_DELETED = "plan_deleted"  # {commitment_id, source}
    CHAT_MESSAGE_SENT = "chat_message_sent"  # {length, intent, reply_ms, ok}
    # Day planner (ADR-0040)
    DAY_PLAN_PROPOSED = "day_plan_proposed"  # {blocks, tasks, adjusted}
    DAY_PLAN_CONFIRMED = "day_plan_confirmed"  # {created, scheduled, skipped, source}
    # Reminders and check-ins
    # On-device task nudges (ADR-0044): scheduled vs delivered is the delivery rate.
    REMINDER_SCHEDULED = "reminder_scheduled"  # {commitment_id, kind, step, fire_at_ms, exact}
    REMINDER_DELIVERED = "reminder_delivered"  # {commitment_id, kind, step, shown, late_ms}
    REMINDER_RESPONSE = "reminder_response"  # {commitment_id, kind, action, response_ms}
    # Task timer (ADR-0044): actual against planned minutes
    TIMER_STARTED = "timer_started"  # {commitment_id, planned_minutes, source}
    TIMER_STOPPED = "timer_stopped"  # {commitment_id, planned_minutes, actual_minutes, outcome}
    # First run and permissions
    ONBOARDING_STEP = "onboarding_step"  # {step, index, action}
    PERMISSION_RESULT = "permission_result"  # {permission, granted}
    # Problems the user hit
    CLIENT_ERROR = "client_error"  # {kind, message, stack, screen, fatal}
    API_ERROR = "api_error"  # {method, endpoint, status, latency_ms, network}
    NATIVE_ERROR = "native_error"  # {module, operation, message}


ERROR_EVENT_TYPES = frozenset(
    {UsageEventType.CLIENT_ERROR, UsageEventType.API_ERROR, UsageEventType.NATIVE_ERROR}
)


class NudgeResponse(str, Enum):
    """What the user did with a distraction nudge (nudge_response.response)."""

    WENT_BACK = "went_back"
    SNOOZED = "snoozed"
    MOVED = "moved"
    IGNORED = "ignored"  # left the nudge (Home, screen off) without choosing
    DISMISSED = "dismissed"  # pressed Back on the nudge


class UsageEventIn(BaseModel):
    """One uploaded event. Validated per event so one bad event can't sink a batch."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(..., description="Client-generated id; retries with the same id are ignored.")
    type: UsageEventType
    occurred_at: datetime = Field(..., description="When it happened on the phone.")
    properties: dict[str, PropertyValue] = Field(default_factory=dict)

    @field_validator("id")
    @classmethod
    def _check_id(cls, value: str) -> str:
        """Ids are short opaque tokens."""
        if not _CLIENT_ID_RE.match(value):
            raise ValueError("id must be 8-64 letters, digits, '-' or '_'")
        return value

    @model_validator(mode="after")
    def _check_properties(self) -> "UsageEventIn":
        """Flat, short, and free of anything that names what the user wrote."""
        props = self.properties
        if len(props) > settings.usage_event_max_properties:
            raise ValueError(f"at most {settings.usage_event_max_properties} properties")
        is_error = self.type in ERROR_EVENT_TYPES
        for key, value in props.items():
            _check_property(key, value, is_error)
        return self


def _check_property(key: str, value: PropertyValue, is_error: bool) -> None:
    """
    Validate one property.

    Args:
        key: Property name.
        value: Its scalar value.
        is_error: Whether the event is an error event (long detail allowed).

    Raises:
        ValueError: On a malformed or forbidden key, or an over-long string.
    """
    if not _KEY_RE.match(key):
        raise ValueError(f"property key {key!r} must be snake_case")
    if key in FORBIDDEN_PROPERTY_KEYS:
        raise ValueError(f"property {key!r} is not allowed: no chat or plan text")
    detail = key in ERROR_DETAIL_KEYS
    if detail and not is_error:
        raise ValueError(f"property {key!r} is only allowed on error events")
    if isinstance(value, str):
        limit = (
            settings.usage_error_detail_max_length if detail else settings.usage_property_max_length
        )
        if len(value) > limit:
            raise ValueError(f"property {key!r} is longer than {limit} characters")


class UsageBatchIn(BaseModel):
    """
    Body for POST /usage/events.

    Events arrive as raw objects and are validated one at a time by the
    service, so a single malformed or unknown event is counted as rejected
    instead of failing the whole upload (which an offline queue would retry
    forever).
    """

    model_config = ConfigDict(extra="forbid")

    events: list[dict[str, Any]] = Field(..., max_length=settings.usage_ingest_max_batch)


class UsageIngestResponse(BaseModel):
    """Result of an upload."""

    accepted: int = Field(..., description="Newly stored events.")
    duplicates: int = Field(..., description="Events already stored by an earlier upload.")
    rejected: int = Field(..., description="Events that failed validation (dropped).")
    enabled: bool = Field(..., description="False: the log is off; stop collecting.")


class UsageSettingsResponse(BaseModel):
    """GET /usage/settings — should the app collect at all?"""

    enabled: bool


class UsageEventOut(BaseModel):
    """A stored event, as exported."""

    id: str = Field(..., description="The client event id.")
    type: str
    occurred_at: datetime
    received_at: datetime
    properties: dict[str, PropertyValue]


class UsageEventsResponse(BaseModel):
    """GET /usage/events — raw events for a local date range."""

    start: date
    end: date
    timezone: str
    count: int
    truncated: bool = Field(..., description="True if the range held more than the read cap.")
    events: list[UsageEventOut]


# ---------------------------------------------------------------------------
# Daily summary
# ---------------------------------------------------------------------------


class CountedItem(BaseModel):
    """A name and how often it came up."""

    name: str
    count: int


class AppUsage(BaseModel):
    """Opening the app and moving around it."""

    opens: int
    launches: int
    foregrounds: int
    screen_views: dict[str, int]


class NudgeSummary(BaseModel):
    """Distraction nudges and how they were answered."""

    distractions: int
    shown: int
    responses: dict[str, int]
    answered_rate: float | None = Field(
        ..., description="Share of shown nudges answered with a choice (not ignored/dismissed)."
    )
    went_back_rate: float | None = Field(..., description="Share of shown nudges -> went back.")
    median_response_ms: int | None
    top_distractors: list[CountedItem]


class BlockSummary(BaseModel):
    """Timed blocks: distinct blocks per outcome."""

    started: int
    ended: int
    kept: int = Field(..., description="Marked done, or ended done.")
    moved: int
    skipped: int = Field(..., description="Ended still open, or deleted.")
    edited: int


class PlanSummary(BaseModel):
    """Plans created and changed, by source (chat or manual), and day plans (ADR-0040)."""

    created: dict[str, int]
    changed: dict[str, int]
    deleted: int
    day_plans_proposed: int = 0
    day_plans_confirmed: int = 0


class ChatSummary(BaseModel):
    """Chat use, counts and lengths only."""

    messages: int
    average_length: float | None
    failed: int


class ReminderSummary(BaseModel):
    """Reminders and check-ins scheduled, delivered and acted on, and task timers (ADR-0044)."""

    scheduled: int = 0
    delivered: int
    responses: dict[str, int]
    timers_started: int = 0
    timers_done: int = 0
    timer_planned_minutes: int = 0
    timer_actual_minutes: int = 0


class ErrorItem(BaseModel):
    """One error, as it happened."""

    at: datetime
    type: str
    properties: dict[str, PropertyValue]


class ErrorSummary(BaseModel):
    """What went wrong."""

    total: int
    by_type: dict[str, int]
    top_api_failures: list[CountedItem]
    items: list[ErrorItem]


class TimelineItem(BaseModel):
    """One event on the day's timeline."""

    at: datetime
    type: str
    properties: dict[str, PropertyValue]


class UsageDaySummary(BaseModel):
    """GET /usage/summary — one local day, aggregated."""

    date: date
    timezone: str
    enabled: bool
    total_events: int
    by_type: dict[str, int]
    app: AppUsage
    nudges: NudgeSummary
    blocks: BlockSummary
    plans: PlanSummary
    chat: ChatSummary
    reminders: ReminderSummary
    onboarding: list[TimelineItem]
    permissions: list[TimelineItem]
    errors: ErrorSummary
    timeline: list[TimelineItem]
