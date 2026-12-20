"""
focus.py — Pydantic schemas for focus rules (ADR-0029).

Focus rules are what a phone or browser client needs to guard a focus
block: which of today's blocks are guarded, and which apps and sites
distract this user. Detection runs on the device. The server only learns
what the user did about a nudge (the outcome), never what triggered it.

  DistractionTargetCreate   - what POST /focus/targets accepts
  DistractionTargetResponse - a stored target
  FocusEventCreate          - what POST /focus/events accepts (outcome only)
  FocusEventResponse        - a stored focus event
  GuardedBlock              - one guarded block occurring today
  FocusTodayResponse        - GET /focus/today: blocks + targets in one payload
"""

import re
from datetime import date, datetime
from enum import Enum
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

# Bare host name: dot-separated labels of letters, digits and inner hyphens,
# at least two labels ("youtube.com"). No scheme, port, path, or query, so
# a URL can never be stored as a target.
_DOMAIN_RE = re.compile(
    r"^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$"
)

# Android application id: two or more dot-separated segments, each starting
# with a letter ("com.instagram.android").
_PACKAGE_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$")

_MAX_TARGET_LENGTH = 255


class DistractionKind(str, Enum):
    """What sort of thing a distraction target names."""

    ANDROID_PACKAGE = "android_package"
    WEB_DOMAIN = "web_domain"


class FocusOutcome(str, Enum):
    """What the user did when a guarded block caught a distraction."""

    WENT_BACK = "went_back"  # returned to the planned work
    MOVED = "moved"  # moved the block to another time
    SNOOZED = "snoozed"  # asked for a few more minutes
    DISMISSED = "dismissed"  # waved the nudge away


def normalize_domain(raw: str) -> str:
    """
    Canonicalize a host name for storage and matching.

    Lowercases, trims whitespace and a trailing dot, and drops a leading
    "www." so "WWW.YouTube.com" and "youtube.com" are the same target.

    Args:
        raw: A host name as typed or observed.

    Returns:
        The canonical host name (not validated).
    """
    host = raw.strip().lower().rstrip(".")
    return host.removeprefix("www.")


def normalize_target_value(kind: DistractionKind, raw: str) -> str:
    """
    Canonicalize and validate a target value for its kind.

    Args:
        kind: The target kind.
        raw: The value as sent by the client.

    Returns:
        The canonical value.

    Raises:
        ValueError: If the value is not a bare domain / Android package id.
    """
    if kind is DistractionKind.WEB_DOMAIN:
        value = normalize_domain(raw)
        if not _DOMAIN_RE.match(value):
            raise ValueError("web_domain must be a bare domain like 'youtube.com', not a URL")
        return value
    value = raw.strip()
    if len(value) > _MAX_TARGET_LENGTH or not _PACKAGE_RE.match(value):
        raise ValueError("android_package must be an app id like 'com.instagram.android'")
    return value


class DistractionTargetCreate(BaseModel):
    """Body for POST /focus/targets."""

    model_config = ConfigDict(extra="forbid")

    kind: DistractionKind
    value: str = Field(..., min_length=1, max_length=_MAX_TARGET_LENGTH)

    @model_validator(mode="after")
    def _normalize(self) -> "DistractionTargetCreate":
        """Canonicalize `value` for its kind (rejects URLs and junk)."""
        self.value = normalize_target_value(self.kind, self.value)
        return self


class DistractionTargetResponse(BaseModel):
    """A stored distraction target."""

    id: UUID
    kind: DistractionKind
    value: str
    created_at: datetime


class FocusEventCreate(BaseModel):
    """
    Body for POST /focus/events.

    Outcome only. extra="forbid" makes the minimization structural: a
    client that tries to send a URL, an app name, or usage data gets a 422
    instead of having the field silently dropped.
    """

    model_config = ConfigDict(extra="forbid")

    block_id: UUID = Field(..., description="The guarded block (commitment) id.")
    outcome: FocusOutcome
    occurred_at: datetime = Field(..., description="When the user chose the outcome.")


class FocusEventResponse(BaseModel):
    """A stored focus event."""

    id: UUID
    block_id: UUID
    outcome: FocusOutcome
    occurred_at: datetime
    created_at: datetime


class GuardedBlock(BaseModel):
    """
    One guarded block occurrence that overlaps the user's today.

    A daily block that started late yesterday and runs past midnight
    appears with yesterday's start, so the same id can show up twice (that
    spill-over plus today's own occurrence). Clients key on (id, start).
    """

    id: UUID = Field(..., description="The commitment id.")
    text: str
    reminder_phrase: str | None
    start: datetime
    end: datetime


class FocusTodayResponse(BaseModel):
    """GET /focus/today — everything a client needs to guard today."""

    day: date = Field(..., description="The user's local today (YYYY-MM-DD).")
    timezone: str = Field(..., description="IANA zone 'today' was computed in.")
    generated_at: datetime
    blocks: list[GuardedBlock] = Field(..., description="Guarded blocks, by start time.")
    targets: list[DistractionTargetResponse]
