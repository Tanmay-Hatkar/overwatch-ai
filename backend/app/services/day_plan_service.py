"""
day_plan_service.py — The AI day planner (ADR-0040).

Two jobs, both scoped to one user:

  propose()  one dedicated LLM call lays out one day — the rest of today,
             or a whole day ahead ("plan tomorrow", "plan Saturday") — as
             time blocks around what is already fixed (calendar events,
             timed commitments, and times the user says they're taken).
             Nothing is written: the plan is a proposal the client holds
             until the user locks it in or asks for changes.
  lock_in()  turns the task blocks of a proposal, and the fixed times the
             user stated, into commitments through CommitmentService — a
             new commitment per block, or a time for an existing
             unscheduled one. Breaks, calendar events and existing
             commitments are never saved again.

The server, not the LLM, decides what is on the calendar and what is in the
past: fixed blocks from real data are built by the server, and a block the
LLM puts on another day (or, today, before now) is dropped, so a plan never
schedules anything that has already happened. The LLM may add fixed blocks
only for times the user stated ("my shift is 6 to 1:40").
"""

import json
import logging
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from app.agents.orchestrator import call_llm
from app.config import settings
from app.models.chat import ChatTurn
from app.models.commitment import (
    MAX_DURATION_MINUTES,
    CommitmentCreate,
    CommitmentKind,
    CommitmentResponse,
    CommitmentStatus,
    CommitmentUpdate,
    Recurrence,
)
from app.models.day_plan import PlanBlock, PlanLockResult, _DayPlanResult, _PlannedBlockDraft
from app.prompts.day_plan import SYSTEM_PROMPT, USER_TEMPLATE
from app.services.calendar_service import CalendarService
from app.services.commitment_kinds import parse_kind
from app.services.commitment_service import CommitmentService
from app.services.date_resolution import day_label
from app.services.timed_block_fields import parse_duration_minutes, parse_focus
from app.services.timezone_utils import to_user_date

logger = logging.getLogger(__name__)


# The kinds the planning LLM may propose; a missing kind means a task. A
# 'fixed' draft is a time the user said they're taken (a shift, a class);
# the server adds calendar events and timed commitments itself. Anything
# else is dropped.
_DRAFT_KINDS: dict[str | None, str] = {
    None: "task",
    "task": "task",
    "break": "break",
    "fixed": "fixed",
}


class DayPlanError(Exception):
    """Raised when the planning LLM is unavailable or returns unusable output."""


def spoken_time(moment: datetime, user_tz: ZoneInfo) -> str:
    """
    A time the way it reads aloud: '9:30 AM', or '2 PM' on the hour.

    Args:
        moment: A tz-aware instant.
        user_tz: The user's timezone.

    Returns:
        The local clock time, hour without a leading zero.
    """
    local = moment.astimezone(user_tz)
    fmt = "%I %p" if local.minute == 0 else "%I:%M %p"
    return local.strftime(fmt).lstrip("0")


def _hhmm(moment: datetime, user_tz: ZoneInfo) -> str:
    """A tz-aware instant as the user's local 'HH:MM' (24-hour)."""
    return moment.astimezone(user_tz).strftime("%H:%M")


class DayPlanService:
    """Proposes a time-blocked plan for one day, and locks one in."""

    def __init__(
        self,
        commitment_service: CommitmentService,
        calendar_service: CalendarService | None = None,
    ) -> None:
        self._commitments = commitment_service
        self._calendar = calendar_service

    # ------------------------------------------------------------------
    # Propose
    # ------------------------------------------------------------------

    def propose(
        self,
        user_id: UUID,
        message: str,
        history: list[ChatTurn],
        current_plan: list[PlanBlock] | None,
        now_local: datetime,
        plan_date: date | None = None,
    ) -> tuple[str, list[PlanBlock]]:
        """
        Plan one day for the user (or re-plan an adjusted proposal).

        Args:
            user_id: The signed-in user.
            message: What the user just said.
            history: Recent conversation turns, oldest first.
            current_plan: The proposal awaiting confirmation, if any.
            now_local: The current moment in the user's timezone.
            plan_date: The day to plan (the user's local date); None = today.

        Returns:
            (reply, blocks): a spoken-friendly reply that names the day,
            and the whole plan — fixed items plus the proposed tasks and
            breaks — sorted by start.

        Raises:
            DayPlanError: If the LLM is unavailable or its output unusable.
        """
        user_tz = now_local.tzinfo
        assert isinstance(user_tz, ZoneInfo)
        target = plan_date or now_local.date()
        fixed = self.fixed_blocks(user_id, now_local, target)
        unscheduled = self.unscheduled(user_id)
        earliest = self.earliest_for(now_local, target)
        prompt = self._build_prompt(
            now_local, target, fixed, unscheduled, current_plan, history, message
        )
        raw = call_llm(
            system_prompt=SYSTEM_PROMPT,
            user_prompt=prompt,
            temperature=settings.llm_intent_temperature,
            max_tokens=settings.day_plan_max_tokens,
        )
        if raw is None:
            raise DayPlanError("LLM unavailable — no provider succeeded")
        result = self._parse(raw)
        allowed_ids = {c.id for c in unscheduled}
        proposed = self._to_blocks(result.blocks, earliest, target, allowed_ids)
        proposed = [b for b in proposed if not self._repeats_fixed(b, fixed)]
        blocks = sorted(fixed + proposed, key=lambda b: b.start)
        reply = self.name_the_day(result.reply.strip(), target, now_local.date())
        return reply, blocks[: settings.day_plan_max_blocks]

    def _build_prompt(
        self,
        now_local: datetime,
        target: date,
        fixed: list[PlanBlock],
        unscheduled: list[CommitmentResponse],
        current_plan: list[PlanBlock] | None,
        history: list[ChatTurn],
        message: str,
    ) -> str:
        """The planning call's user prompt for one target day."""
        user_tz = now_local.tzinfo
        assert isinstance(user_tz, ZoneInfo)
        is_today = target == now_local.date()
        if is_today:
            earliest = _hhmm(self.earliest_start(now_local), user_tz)
            start_note = "now, rounded up. NEVER schedule anything earlier"
        else:
            earliest = f"{settings.day_plan_wake_hour:02d}:00"
            start_note = (
                "a sensible wake time. Start later if the first fixed item runs past it, "
                "earlier only if the user says they're up earlier"
            )
        return USER_TEMPLATE.format(
            now_time=now_local.strftime("%I:%M %p").lstrip("0"),
            today_name=now_local.strftime("%A"),
            today_date=now_local.date().isoformat(),
            plan_label=day_label(target, now_local.date()),
            plan_name=target.strftime("%A"),
            plan_date=target.isoformat(),
            earliest_start=earliest,
            start_note=start_note,
            day_end=f"{settings.day_plan_default_end_hour:02d}:00",
            fixed_list=self._format_fixed(fixed, user_tz),
            unscheduled_list=self._format_unscheduled(unscheduled),
            current_plan=self._format_current_plan(current_plan, user_tz),
            conversation=self._format_history(history),
            message=message,
        )

    @staticmethod
    def name_the_day(reply: str, target: date, today: date) -> str:
        """
        Make sure a plan's reply says which day it is for.

        Args:
            reply: The planner's reply.
            target: The planned day.
            today: The user's current date.

        Returns:
            The reply, led by "This is for tomorrow." (or the day) when it
            plans a day other than today and doesn't already name it.
        """
        if target == today:
            return reply
        label = day_label(target, today)
        lowered = reply.lower()
        named = {label.lower(), target.strftime("%A").lower()}
        if any(name in lowered for name in named):
            return reply
        return f"This is for {label}. {reply}".strip()

    @staticmethod
    def _repeats_fixed(block: PlanBlock, fixed: list[PlanBlock]) -> bool:
        """True for an LLM 'fixed' block that starts with one the server already has."""
        return block.kind == "fixed" and any(f.start == block.start for f in fixed)

    def earliest_for(self, now_local: datetime, target: date) -> datetime:
        """
        The earliest a task or break may start on the target day.

        Args:
            now_local: The current moment in the user's timezone.
            target: The planned day.

        Returns:
            Today: now, rounded up. A later day: its midnight (the prompt
            asks for a sensible wake time; the server only keeps the plan
            on that day).
        """
        if target == now_local.date():
            return self.earliest_start(now_local)
        return datetime.combine(target, time(0, 0), tzinfo=now_local.tzinfo)

    @staticmethod
    def earliest_start(now_local: datetime) -> datetime:
        """Now, rounded up to the next settings.day_plan_start_round_minutes."""
        step = settings.day_plan_start_round_minutes
        base = now_local.replace(second=0, microsecond=0)
        if base < now_local:
            base += timedelta(minutes=1)
        return base + timedelta(minutes=(-base.minute) % step)

    def fixed_blocks(
        self, user_id: UUID, now_local: datetime, target: date | None = None
    ) -> list[PlanBlock]:
        """
        What is already on the target day's schedule and not over yet.

        Args:
            user_id: The signed-in user.
            now_local: The current moment in the user's timezone.
            target: The planned day; None = today.

        Returns:
            Calendar events (not all-day) and open timed commitments on
            that day, as 'fixed' blocks.
        """
        user_tz = now_local.tzinfo
        assert isinstance(user_tz, ZoneInfo)
        day = target or now_local.date()
        return self._calendar_blocks(now_local, day, user_tz) + self._commitment_blocks(
            user_id, now_local, day, user_tz
        )

    def _calendar_blocks(
        self, now_local: datetime, day: date, user_tz: ZoneInfo
    ) -> list[PlanBlock]:
        """The day's remaining timed calendar events as fixed blocks."""
        if self._calendar is None:
            return []
        blocks = []
        for event in self._calendar.list_local_day(day, user_tz):
            if event.all_day or event.end_at <= now_local:
                continue
            minutes = int((event.end_at - event.start_at).total_seconds() // 60)
            blocks.append(
                PlanBlock(
                    text=(event.title or "Busy")[:200],
                    start=event.start_at,
                    duration_minutes=minutes if minutes >= 1 else None,
                    kind="fixed",
                )
            )
        return blocks

    def _commitment_blocks(
        self, user_id: UUID, now_local: datetime, day: date, user_tz: ZoneInfo
    ) -> list[PlanBlock]:
        """Open commitments due on the day that haven't ended, as fixed blocks."""
        blocks = []
        for c in self._commitments.list(user_id, status=CommitmentStatus.OPEN):
            if c.due_at is None or to_user_date(c.due_at, user_tz) != day:
                continue
            end = c.due_at + timedelta(minutes=c.duration_minutes or 0)
            if end < now_local:
                continue
            blocks.append(
                PlanBlock(
                    text=c.text[:200],
                    start=c.due_at,
                    duration_minutes=c.duration_minutes,
                    kind="fixed",
                    focus=c.focus,
                    commitment_id=c.id,
                    item_kind=c.kind,
                )
            )
        return blocks

    def unscheduled(self, user_id: UUID) -> list[CommitmentResponse]:
        """
        Open one-off commitments with no time yet: the ones a plan may schedule.

        A day task (a follow-up, ADR-0049) is left out: giving it a time would
        turn on a reminder the user didn't ask for.
        """
        return [
            c
            for c in self._commitments.list(user_id, status=CommitmentStatus.OPEN)
            if c.due_at is None and c.due_on is None and c.recurrence == Recurrence.NONE
        ]

    # ------------------------------------------------------------------
    # Lock in
    # ------------------------------------------------------------------

    def lock_in(self, user_id: UUID, blocks: list[PlanBlock], user_tz: ZoneInfo) -> PlanLockResult:
        """
        Save a proposal's task blocks and stated fixed blocks as commitments.

        All blocks are saved in one transaction: if any save fails, none
        is kept. A block already over is skipped; one already running is
        saved from now to its end. A new task is skipped when an open
        commitment with the same text already starts inside the block's
        planned window, so locking in the same plan twice (even minutes
        later, after a running block was clipped to now) saves nothing
        twice. A block naming an existing commitment gives it a time only
        if it is still open and unscheduled; otherwise it is skipped rather
        than duplicated.

        Args:
            user_id: The signed-in user.
            blocks: The proposal as the client holds it.
            user_tz: The user's timezone, for the reply's times.

        Returns:
            What was created, what was scheduled, how many were skipped,
            and a spoken-friendly reply.
        """
        now = datetime.now(UTC).replace(second=0, microsecond=0)
        result = PlanLockResult(reply="")
        with self._commitments.atomic():
            saved_slots = [
                (c.text, c.due_at)
                for c in self._commitments.list(user_id, status=CommitmentStatus.OPEN)
                if c.due_at is not None
            ]
            for block in blocks:
                if not self._is_saved(block) or not block.duration_minutes:
                    continue
                start, minutes = self._clip_to_now(block, now)
                is_duplicate = block.commitment_id is None and self._already_saved(
                    block, saved_slots
                )
                if minutes is None or is_duplicate:
                    result.skipped += 1
                    continue
                saved = self._save_block(user_id, block, start, minutes)
                if saved is None:
                    result.skipped += 1
                    continue
                saved_slots.append((saved.text, saved.due_at))
                if block.commitment_id is not None:
                    result.scheduled.append(saved)
                else:
                    result.created.append(saved)
        result.reply = self._lock_reply(result, user_tz)
        return result

    @staticmethod
    def _is_saved(block: PlanBlock) -> bool:
        """True for a task block, or a fixed block the user stated (not one already on record)."""
        if block.kind == "fixed":
            return block.stated and block.commitment_id is None
        return block.kind == "task"

    @staticmethod
    def _already_saved(block: PlanBlock, saved_slots: list[tuple[str, datetime | None]]) -> bool:
        """True if an open commitment with the block's text starts inside its planned window."""
        assert block.duration_minutes is not None
        end = block.start + timedelta(minutes=block.duration_minutes)
        return any(
            text == block.text and due_at is not None and block.start <= due_at < end
            for text, due_at in saved_slots
        )

    @staticmethod
    def _clip_to_now(block: PlanBlock, now: datetime) -> tuple[datetime, int | None]:
        """(start, minutes) of the block's part not yet over; minutes None if it's over."""
        assert block.duration_minutes is not None
        end = block.start + timedelta(minutes=block.duration_minutes)
        if end <= now:
            return block.start, None
        if block.start >= now:
            return block.start, block.duration_minutes
        return now, max(1, int((end - now).total_seconds() // 60))

    def _save_block(
        self, user_id: UUID, block: PlanBlock, start: datetime, minutes: int
    ) -> CommitmentResponse | None:
        """Create the block's commitment, or schedule the existing one it names."""
        if block.commitment_id is None:
            return self._commitments.create(
                user_id,
                CommitmentCreate(
                    text=block.text,
                    due_at=start,
                    duration_minutes=minutes,
                    focus=block.focus,
                    kind=block.item_kind or self._default_kind(block),
                    reminder_lead_minutes=0,
                    reminder_phrase=(block.reminder_phrase or "").strip() or None,
                ),
            )
        existing = self._commitments.get(user_id, block.commitment_id)
        if (
            existing is None
            or existing.status != CommitmentStatus.OPEN
            or existing.due_at is not None
            or existing.recurrence != Recurrence.NONE
        ):
            logger.warning("plan lock-in: %s is no longer schedulable", block.commitment_id)
            return None
        return self._commitments.update(
            user_id,
            block.commitment_id,
            CommitmentUpdate(
                due_at=start,
                duration_minutes=minutes,
                focus=block.focus,
                reminder_phrase=(block.reminder_phrase or "").strip() or None,
            ),
        )

    @staticmethod
    def _default_kind(block: PlanBlock) -> CommitmentKind:
        """A block with no kind: an event if fixed, a focus block if guarded, else a todo."""
        if block.kind == "fixed":
            return CommitmentKind.EVENT
        return CommitmentKind.FOCUS if block.focus else CommitmentKind.TODO

    @staticmethod
    def _lock_reply(result: PlanLockResult, user_tz: ZoneInfo) -> str:
        """'Locked in. 4 blocks on your schedule, starting with X [tomorrow] at 9:30 AM.'"""
        saved = sorted(result.created + result.scheduled, key=lambda c: c.due_at or datetime.max)
        if not saved:
            return (
                "Nothing new to lock in — those blocks are over or already on your schedule. "
                "Want a fresh plan?"
            )
        first = saved[0]
        count = f"{len(saved)} block{'s' if len(saved) != 1 else ''}"
        if first.due_at is None:
            return f"Locked in. {count} on your schedule, starting with {first.text} soon."
        today = datetime.now(user_tz).date()
        day = to_user_date(first.due_at, user_tz)
        when = spoken_time(first.due_at, user_tz)
        on_day = "" if day == today else f" {day_label(day, today)}"
        return f"Locked in. {count} on your schedule, starting with {first.text}{on_day} at {when}."

    # ------------------------------------------------------------------
    # LLM output → blocks
    # ------------------------------------------------------------------

    @staticmethod
    def _parse(raw: str) -> _DayPlanResult:
        """Strip a ``` fence, parse JSON, validate against the plan schema."""
        cleaned = raw.strip()
        if cleaned.startswith("```"):
            cleaned = cleaned.split("\n", 1)[1] if "\n" in cleaned else cleaned[3:]
            cleaned = cleaned.rsplit("```", 1)[0]
        try:
            return _DayPlanResult(**json.loads(cleaned))
        except (json.JSONDecodeError, TypeError, ValueError) as e:
            logger.warning("Day plan LLM returned unusable output: %r", raw)
            raise DayPlanError(f"planner output was not a valid plan: {e}") from e

    def _to_blocks(
        self,
        drafts: list[_PlannedBlockDraft],
        earliest: datetime,
        day: date,
        allowed_ids: set[UUID],
    ) -> list[PlanBlock]:
        """Validate the LLM's drafts for the planned day, dropping any that can't be used."""
        blocks: list[PlanBlock] = []
        used_ids: set[UUID] = set()
        for draft in drafts:
            block = self._to_block(draft, earliest, day, allowed_ids - used_ids)
            if block is None:
                continue
            if block.commitment_id is not None:
                used_ids.add(block.commitment_id)
            blocks.append(block)
        return blocks

    def _to_block(
        self,
        draft: _PlannedBlockDraft,
        earliest: datetime,
        day: date,
        allowed_ids: set[UUID],
    ) -> PlanBlock | None:
        """
        One draft as a PlanBlock, or None if it's empty, mistimed or in the past.

        A task or break may not start before `earliest`. A fixed block (a
        time the user stated) keeps the user's times, so it may start
        earlier, but one already over is dropped.
        """
        text = (draft.text or "").strip()[:200]
        kind = _DRAFT_KINDS.get(draft.kind)
        user_tz = earliest.tzinfo
        assert isinstance(user_tz, ZoneInfo)
        start = self._parse_start(draft.start, day, user_tz)
        if not text or kind is None or start is None:
            return None
        minutes = self._minutes_until(start, draft.end) or parse_duration_minutes(
            draft.duration_minutes, start
        )
        if minutes is None:
            return None
        too_early = (
            start + timedelta(minutes=minutes) <= earliest if kind == "fixed" else start < earliest
        )
        if too_early:
            logger.warning("day plan: dropped %r starting before %s", text, earliest.isoformat())
            return None
        is_task = kind == "task"
        phrase = (draft.reminder_phrase or "").strip()[:200] if is_task else ""
        return PlanBlock(
            text=text,
            start=start.astimezone(UTC),
            duration_minutes=minutes,
            kind=kind,
            focus=is_task and parse_focus(draft.focus),
            commitment_id=self._allowed_id(draft.commitment_id, allowed_ids) if is_task else None,
            reminder_phrase=phrase or None,
            item_kind=self._item_kind(draft.item_kind) if kind != "break" else None,
            stated=kind == "fixed",
        )

    @staticmethod
    def _item_kind(raw: Any) -> CommitmentKind | None:
        """The draft's kind; planning a day never sets an alarm (ADR-0050)."""
        kind = parse_kind(raw)
        return CommitmentKind.REMINDER if kind is CommitmentKind.ALARM else kind

    @staticmethod
    def _parse_start(raw: str | None, day: date, user_tz: ZoneInfo) -> datetime | None:
        """'HH:MM' on the planned day as a tz-aware local datetime; None for any other format."""
        if not raw:
            return None
        try:
            hour, minute = (int(part) for part in raw.strip().split(":"))
            return datetime.combine(day, time(hour, minute), tzinfo=user_tz)
        except (ValueError, TypeError):
            logger.warning("day plan: unusable start %r", raw)
            return None

    @staticmethod
    def _minutes_until(start: datetime, raw_end: str | None) -> int | None:
        """
        A block's length from its stated end ('HH:MM'), or None if unusable.

        People say "6am to 1:40" meaning 1:40 PM, so an end that reads at or
        before the start moves 12 hours on (twice at most: "11pm to 1"
        ends at 1 AM the next day).
        """
        if not raw_end:
            return None
        try:
            hour, minute = (int(part) for part in raw_end.strip().split(":"))
            end = datetime.combine(start.date(), time(hour, minute), tzinfo=start.tzinfo)
        except (ValueError, TypeError):
            logger.warning("day plan: unusable end %r", raw_end)
            return None
        for _ in range(2):
            if end > start:
                break
            end += timedelta(hours=12)
        minutes = int((end - start).total_seconds() // 60)
        return minutes if 1 <= minutes <= MAX_DURATION_MINUTES else None

    @staticmethod
    def _allowed_id(raw: str | None, allowed_ids: set[UUID]) -> UUID | None:
        """The draft's commitment_id if it names a schedulable commitment, else None."""
        if not raw:
            return None
        try:
            parsed = UUID(raw)
        except ValueError:
            return None
        return parsed if parsed in allowed_ids else None

    # ------------------------------------------------------------------
    # Prompt context
    # ------------------------------------------------------------------

    @staticmethod
    def _span(block: PlanBlock, user_tz: ZoneInfo) -> str:
        """'09:30-10:30', or '09:30' for a block with no length."""
        start = _hhmm(block.start, user_tz)
        if not block.duration_minutes:
            return start
        return f"{start}-{_hhmm(block.start + timedelta(minutes=block.duration_minutes), user_tz)}"

    @classmethod
    def _format_fixed(cls, fixed: list[PlanBlock], user_tz: ZoneInfo) -> str:
        if not fixed:
            return "  (none)"
        ordered = sorted(fixed, key=lambda b: b.start)
        return "\n".join(f"  - {cls._span(b, user_tz)} {b.text}" for b in ordered)

    @staticmethod
    def _format_unscheduled(items: list[CommitmentResponse]) -> str:
        if not items:
            return "  (none)"
        return "\n".join(f'  - id={c.id} "{c.text}"' for c in items)

    @classmethod
    def _format_current_plan(cls, plan: list[PlanBlock] | None, user_tz: ZoneInfo) -> str:
        proposed = list(plan or [])
        if not any(b.kind != "fixed" for b in proposed):
            return "  (none)"
        lines = []
        for b in sorted(proposed, key=lambda b: b.start):
            extra = f" [{b.kind}]" if b.kind != "task" else ""
            extra += " [focus]" if b.focus else ""
            extra += f" commitment_id={b.commitment_id}" if b.commitment_id else ""
            extra += f" item_kind={b.item_kind.value}" if b.item_kind else ""
            lines.append(f"  - {cls._span(b, user_tz)} {b.text}{extra}")
        return "\n".join(lines)

    @staticmethod
    def _format_history(history: list[ChatTurn]) -> str:
        if not history:
            return "  (no prior turns)"
        return "\n".join(
            f"  {'User' if t.role == 'user' else 'Assistant'}: {t.content}" for t in history[-10:]
        )
