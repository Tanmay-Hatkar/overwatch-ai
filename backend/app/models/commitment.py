"""
commitment.py — Pydantic schemas for the Commitment domain entity.

A Commitment is the core primitive of Hyperfocus:
  "Something the user said they'd do, by some time."

Multiple schemas exist because the API exposes different shapes for
different operations:

  CommitmentKind     - what sort of item it is: todo, meeting, event, ... (ADR-0041)
  CommitmentBase     - shared fields (text, due_at, duration_minutes, focus, kind, must_do, ...)
  CommitmentCreate   - what POST /commitments accepts
  CommitmentUpdate   - what PATCH /commitments/{id} accepts (all fields optional)
  CommitmentResponse - what the API returns (adds id, status, timestamps)

This separation is a standard pattern: request schemas and response schemas
are different because the server fills in fields the client never sends
(id, created_at, etc.).
"""

from datetime import date, datetime
from enum import Enum
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

# Upper bound on a single block's length: one day. Longer plans are not a
# block the app can meaningfully guard.
MAX_DURATION_MINUTES = 1440

# "Every N days" (ADR-0049): 1 is daily, and past two months it isn't a rhythm.
# Migration 020 has the same limits.
MIN_REPEAT_DAYS = 2
MAX_REPEAT_DAYS = 60


class CommitmentStatus(str, Enum):
    """All valid states for a Commitment."""

    OPEN = "open"
    DONE = "done"
    ABANDONED = "abandoned"


class Recurrence(str, Enum):
    """How often a commitment repeats. NONE = a one-off."""

    NONE = "none"
    DAILY = "daily"
    WEEKLY = "weekly"
    EVERY_N_DAYS = "every_n_days"  # N is repeat_every_days, counted from when it was done


class CommitmentKind(str, Enum):
    """
    What sort of item a commitment is (ADR-0041). Drives defaults and the
    icon the app shows; the Today timeline treats every kind alike. Only an
    alarm rings at its time; the others get a reminder.
    """

    TODO = "todo"  # something to get done; may have no time, or a due-by
    MEETING = "meeting"  # with other people, at a fixed time
    EVENT = "event"  # an appointment or social plan, at a fixed time
    REMINDER = "reminder"  # a nudge at a moment, no length
    FOCUS = "focus"  # a guarded deep-work block
    ROUTINE = "routine"  # a recurring personal habit: gym, nap, meals
    FOLLOW_UP = "follow_up"  # chase a reply; a task for a day, no reminder (ADR-0049)
    ALARM = "alarm"  # rings at its time like an alarm clock; asked for as one (ADR-0050)


class CommitmentBase(BaseModel):
    """
    Fields shared between input and output schemas.

    Used as a base class for CommitmentCreate and CommitmentResponse.
    Inheritance avoids repeating field definitions.
    """

    text: str = Field(
        ...,  # required
        min_length=1,
        max_length=500,
        description="What the user said they'd do.",
    )
    due_at: datetime | None = Field(
        default=None,
        description="Optional timestamp for when the commitment is due.",
    )
    due_on: date | None = Field(
        default=None,
        description=(
            "The local day this belongs to when it has no clock time (ADR-0049). "
            "It shows on Today that day and nothing buzzes for it. Never set "
            "together with due_at, which wins."
        ),
    )
    repeat_every_days: int | None = Field(
        default=None,
        ge=MIN_REPEAT_DAYS,
        le=MAX_REPEAT_DAYS,
        description="N, when it repeats every N days (sets recurrence to every_n_days).",
    )
    recurrence: Recurrence = Field(
        default=Recurrence.NONE,
        description="How often it repeats. When completed, a recurring item rolls forward.",
    )
    reminder_lead_minutes: int = Field(
        default=0,
        ge=0,
        le=1440,  # at most 24h before
        description=(
            "How many minutes BEFORE due_at to nudge. 0 = fire exactly at the "
            "time (an alarm, e.g. 'wake me at 2pm'). >0 = a heads-up that many "
            "minutes before (e.g. a meeting). Set by the user's phrasing; "
            "editable per item."
        ),
    )
    reminder_phrase: str | None = Field(
        default=None,
        max_length=200,
        description=(
            "Natural, specific-recall phrasing used at reminder time instead of "
            "a raw echo of `text` (e.g. \"You said you'd start interview prep at "
            "2:30 — starting?\"). None means it hasn't been generated yet (e.g. "
            "commitments created before this field existed) — callers fall back "
            "to a templated string in that case."
        ),
    )
    duration_minutes: int | None = Field(
        default=None,
        ge=1,
        le=MAX_DURATION_MINUTES,
        description=(
            "How long the block runs, starting at due_at (ADR-0027). None = "
            "no length known (a plain reminder or todo), never zero."
        ),
    )
    focus: bool = Field(
        default=False,
        description=(
            "Whether this block is guarded against distractions while it "
            "runs (ADR-0027). Off unless the user asked for it."
        ),
    )
    kind: CommitmentKind | None = Field(
        default=None,
        description=(
            "What sort of item this is (ADR-0041). On create, None means "
            "inferred from the other fields: focus, else event when it has a "
            "length, else todo. Always set on a response."
        ),
    )
    must_do: bool = Field(
        default=False,
        description=(
            "The user's starred must-do (ADR-0044): the one task whose phone "
            "nudges escalate until it's done. At most one open commitment per "
            "user has it; starring one unstars the others."
        ),
    )
    group_name: str = Field(
        default="",
        max_length=100,
        description=(
            "Optional user-defined section label (e.g. 'Job Hunt'). '' = "
            "ungrouped. Column predates this exposure (migration 008) — "
            "ADR-0023 cut the manual-grouping UI as ceremony on top of a "
            "chat-first capture flow; reintroduced for the React Native app "
            "(ADR-0025) where creation is already a structured form, so one "
            "more field isn't the same added ceremony. User-created and "
            "reused, not a fixed enum — free text, client suggests previously "
            "used values."
        ),
    )


class CommitmentCreate(CommitmentBase):
    """
    Schema for creating a new Commitment via POST /commitments.

    Inherits text and due_at from CommitmentBase.
    Server fills in id, status='open', created_at, updated_at.
    """

    # Empty body — all needed fields come from CommitmentBase.
    pass


class CommitmentUpdate(BaseModel):
    """
    Schema for partial updates via PATCH /commitments/{id}.

    Every field is optional — clients send only the fields they want to change.
    Does NOT inherit from CommitmentBase because CommitmentBase has required
    fields (text), but for PATCH everything must be optional.
    """

    text: str | None = Field(default=None, min_length=1, max_length=500)
    due_at: datetime | None = None
    due_on: date | None = None  # moves it to that day, with no time (ADR-0049)
    repeat_every_days: int | None = Field(default=None, ge=MIN_REPEAT_DAYS, le=MAX_REPEAT_DAYS)
    times_done: int | None = Field(default=None, ge=0)  # put back by an Undo
    # Put back by an Undo too; an explicit null CLEARS it (it was never done before).
    last_done_on: date | None = None
    status: CommitmentStatus | None = None
    occurrence_due_at: AwareDatetime | None = Field(
        default=None,
        description=(
            "Sent with a Done: the due_at of the occurrence being finished. The "
            "Done is ignored if a repeating commitment is already past it, so one "
            "sent again after a lost reply counts once (ADR-0052)."
        ),
    )
    recurrence: Recurrence | None = None
    reminder_lead_minutes: int | None = Field(default=None, ge=0, le=1440)
    reminder_phrase: str | None = Field(default=None, max_length=200)
    group_name: str | None = Field(default=None, max_length=100)
    # An explicit `"duration_minutes": null` CLEARS the length (unlike the
    # other fields, where None means "leave unchanged") — the service tells
    # the two apart via model_fields_set.
    duration_minutes: int | None = Field(default=None, ge=1, le=MAX_DURATION_MINUTES)
    focus: bool | None = None
    kind: CommitmentKind | None = None
    must_do: bool | None = None


class FollowUpAnswer(BaseModel):
    """One tap-able answer to a FollowUpQuestion."""

    label: str
    changes: dict[str, str] | None = Field(
        default=None,
        description="The PATCH /commitments/{id} body this answer stands for. None = no change.",
    )


class FollowUpQuestion(BaseModel):
    """Something odd about a follow-up, for the user to decide (ADR-0049)."""

    kind: Literal["no_reply", "sunday"]
    text: str
    answers: list[FollowUpAnswer]


class CommitmentResponse(CommitmentBase):
    """
    Schema for API responses. Adds server-managed fields on top of the base.

    Used as the response_model for any endpoint that returns a commitment.
    """

    id: UUID
    status: CommitmentStatus
    kind: CommitmentKind = CommitmentKind.TODO
    times_done: int = 0
    last_done_on: date | None = Field(
        default=None,
        description="The user's local day a repeating item was last finished (ADR-0052).",
    )
    follow_up_questions: list[FollowUpQuestion] = Field(
        default_factory=list,
        description=(
            "What to ask now, set only in the response to the request that "
            "added or finished a follow-up, so each is asked once (ADR-0049)."
        ),
    )
    created_at: datetime
    updated_at: datetime
    stale_check_sent_at: datetime | None = Field(
        default=None,
        description=(
            "When the one-time 'still the plan?' check-in was asked (ADR-0017). "
            "None = not asked yet. Exposed so the client can schedule its own "
            "native-local-notification check-in (reliable, no push dependency) "
            "and skip commitments the server has already asked about."
        ),
    )

    # Allow Pydantic to construct this model from objects with matching
    # attributes (not just dicts). Useful when converting from a dataclass
    # or DB row object to a response.
    model_config = ConfigDict(from_attributes=True)


class CommitmentParseRequest(BaseModel):
    """
    Schema for POST /commitments/parse.

    The user sends a natural language message; the server uses an LLM to
    extract text + due_at and creates the commitment.
    """

    message: str = Field(
        ...,
        min_length=1,
        max_length=500,
        description="Free-form natural language describing the commitment.",
    )
    timezone: str | None = Field(
        default=None,
        max_length=64,
        description=(
            "IANA timezone name (e.g. 'America/Toronto'), used to resolve "
            "'today' for relative-date parsing. None falls back to UTC — "
            "see resolve_timezone()."
        ),
    )
