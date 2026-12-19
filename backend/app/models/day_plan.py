"""
day_plan.py — Pydantic schemas for the AI day planner (ADR-0040).

A day plan is a proposal, never a record: chat answers "plan my day" (or
"plan tomorrow", "plan Saturday") with a list of time blocks for that day,
and nothing is written until the user locks it in. The client holds the
latest proposal and sends it back with the next chat message (so an
adjustment can re-plan from it) or with the lock-in request.

  PlanBlock         - one block of the plan
  PlanLockRequest   - what POST /chat/plan/lock accepts
  PlanLockResult    - what locking a plan changed (and how to undo it)
  _DayPlanResult    - internal: what the planning LLM call returns
"""

from typing import Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field

from app.config import settings
from app.models.commitment import MAX_DURATION_MINUTES, CommitmentKind, CommitmentResponse

# task  - something to do; becomes a commitment when the plan is locked in
# break - a rest or meal; shown, never saved
# fixed - already on the user's schedule (a calendar event or a timed
#         commitment), shown so the plan reads as the whole day and never
#         saved; or a time the user stated (a shift, a class), marked
#         `stated` and saved at lock-in like a task
PlanBlockKind = Literal["task", "break", "fixed"]


class PlanBlock(BaseModel):
    """One time block of a proposed day plan."""

    text: str = Field(..., min_length=1, max_length=200, description="What the block is for.")
    start: AwareDatetime = Field(..., description="When the block starts (with an offset).")
    duration_minutes: int | None = Field(
        default=None,
        ge=1,
        le=MAX_DURATION_MINUTES,
        description="How long it runs. Always set for task and break blocks.",
    )
    kind: PlanBlockKind = Field(default="task")
    focus: bool = Field(default=False, description="Guard the block from distractions.")
    commitment_id: UUID | None = Field(
        default=None,
        description=(
            "For a task: the existing unscheduled commitment this block gives a "
            "time to, instead of creating a new one. For a fixed block: the "
            "timed commitment it shows, if it is one."
        ),
    )
    reminder_phrase: str | None = Field(
        default=None,
        max_length=200,
        description="The recall line spoken at the block's start (ADR-0021).",
    )
    item_kind: CommitmentKind | None = Field(
        default=None,
        description=(
            "What sort of item the block is (ADR-0041): the kind a task block "
            "is saved as, or the kind of the commitment a fixed block shows."
        ),
    )
    stated: bool = Field(
        default=False,
        description=(
            "A fixed block the user stated in chat (a shift), not one from "
            "their calendar or commitments. Saved at lock-in."
        ),
    )


class PlanLockRequest(BaseModel):
    """Request body for POST /chat/plan/lock."""

    blocks: list[PlanBlock] = Field(
        ...,
        min_length=1,
        max_length=settings.day_plan_max_blocks,
        description="The proposal as the client received it.",
    )
    timezone: str | None = Field(default=None, max_length=64)


class PlanLockResult(BaseModel):
    """What locking in a plan changed."""

    reply: str = Field(..., description="Short spoken-friendly confirmation.")
    created: list[CommitmentResponse] = Field(
        default_factory=list,
        description="New commitments, one per task or stated fixed block. Undo deletes them.",
    )
    scheduled: list[CommitmentResponse] = Field(
        default_factory=list,
        description=(
            "Existing unscheduled commitments that were given a time. Undo "
            "clears their due_at, which puts them back as they were."
        ),
    )
    skipped: int = Field(
        default=0, description="Blocks not saved (already over, or no longer schedulable)."
    )


class _PlannedBlockDraft(BaseModel):
    """One block as the planning LLM returns it. Raw values, validated leniently."""

    text: str | None = None
    start: str | None = None  # "HH:MM", 24-hour, on the planned day
    end: str | None = None  # "HH:MM" it ends; preferred over duration_minutes
    duration_minutes: Any = None
    kind: str | None = None
    focus: Any = None
    commitment_id: str | None = None
    reminder_phrase: str | None = None
    item_kind: Any = None


class _DayPlanResult(BaseModel):
    """Parsed structured output of the planning LLM call."""

    blocks: list[_PlannedBlockDraft] = Field(default_factory=list)
    reply: str
