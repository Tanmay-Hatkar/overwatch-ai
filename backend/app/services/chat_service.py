"""
chat_service.py — The conversational chat router.

A single LLM call does TWO jobs:
  1. Classify intent (add_commitment | query | modify_commitment | close_commitment | ...)
  2. Generate a natural-language reply

For add_commitment, the LLM also extracts text + due_at and we persist
the new commitment before returning.

For query, the LLM is given the user's open + overdue commitments and
today's events as context. It answers from that data, never inventing.

For general, the LLM just chats. No DB writes.

For close_commitment (ADR-0043), the LLM names one or more open
commitments by id plus a close_action: done / abandoned are status
changes, deleted is a hard delete. Ids that aren't the user's open
commitments are skipped; if none apply, the reply is replaced with an
honest one, same as for goals. While a day plan awaits confirmation, a
drop or delete aimed at one of its tasks (or at nothing on the list) is
a change to the plan, so the turn is handled as plan_day instead.

For plan_day (ADR-0040, ADR-0042), DayPlanService makes a second, dedicated
LLM call that lays out one day (the rest of today, or the day the user
named; see date_resolution); the plan goes back to the client unsaved.
confirm_plan (or POST /chat/plan/lock) saves the plan the client sent back
as pending_plan, through DayPlanService.lock_in.

For add_goal / log_goal (ADR-0026), the LLM works from a "Weekly goals"
context block and the service creates/re-targets a goal or logs progress
through GoalService. When the action can't be applied (no goal service,
unknown id), the reply is replaced with an honest one rather than letting
the LLM's "Logged" stand for something that didn't happen.

Follow-ups (ADR-0049) are day tasks: _draft_to_create gives them a day and
no time unless the user said one. When one is added or finished, the reply
names its next day, and any question (the next lands on a Sunday, the third
had no reply) ends the reply and goes back in `follow_ups`. Those questions
come from plain rules (follow_up_rules), never from the LLM.

Alarms (ADR-0050): the LLM marks one with kind 'alarm'; one with no time is
asked about, never saved. Once saved, the reply that it is set is written from
the saved alarm (alarm_rules), and the alarms go back in `alarms`. While
settings.alarms_enabled is off (ADR-0054), a new one is saved as a reminder
for that time and the reply says so; an alarm saved before is still one.

Failure handling: if the LLM returns invalid JSON or is unavailable,
raise ChatError. The route turns this into a 503 with a user-readable
message.

Stale-plan check-in interception (ADR-0017): before any of the above,
handle() checks whether the user has a pending "still the plan?" check-in
(sent by StaleCheckScheduler, not yet acknowledged). If so, one small
dedicated LLM call classifies the reply and — for still_valid / abandon /
reschedule — returns immediately without running the normal pipeline. Only
'unrelated' falls through to the normal flow for that same message.
"""

import json
import logging
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from typing import Any, get_args
from uuid import UUID
from zoneinfo import ZoneInfo

from app.agents.orchestrator import call_llm
from app.config import settings
from app.models.chat import (
    ChatRequest,
    ChatResponse,
    ChatTurn,
    CloseAction,
    CommitmentDraft,
    _ChatIntentResult,
)
from app.models.commitment import (
    CommitmentCreate,
    CommitmentKind,
    CommitmentResponse,
    CommitmentStatus,
    CommitmentUpdate,
    Recurrence,
)
from app.models.day_plan import PlanBlock, PlanLockRequest, PlanLockResult
from app.models.goal import GoalCreate, GoalResponse, GoalUpdate
from app.models.stale_check import _StaleCheckReplyResult
from app.prompts.chat import SYSTEM_PROMPT, USER_TEMPLATE
from app.prompts.stale_check_reply import (
    SYSTEM_PROMPT as STALE_CHECK_SYSTEM_PROMPT,
)
from app.prompts.stale_check_reply import (
    USER_TEMPLATE as STALE_CHECK_USER_TEMPLATE,
)
from app.repositories.conversation_repository import ConversationRepository
from app.services.alarm_rules import alarm_confirmation, next_ring, reminder_confirmation
from app.services.calendar_service import CalendarService
from app.services.commitment_kinds import parse_kind
from app.services.commitment_service import CommitmentService
from app.services.date_resolution import plan_target_date, roll_to_upcoming
from app.services.day_plan_service import DayPlanError, DayPlanService
from app.services.day_task_fields import (
    is_follow_up,
    is_unasked_time,
    parse_due_on,
    parse_repeat_days,
)
from app.services.follow_up_rules import at_same_time, day_label
from app.services.goal_service import GoalService
from app.services.timed_block_fields import parse_duration_minutes, parse_focus
from app.services.timezone_utils import commitment_day, resolve_timezone, to_user_date

logger = logging.getLogger(__name__)

# The user turn recorded when the plan card's button locks a plan in, so the
# conversation reads the same as saying it.
LOCK_IN_MESSAGE = "Lock it in"
NO_PENDING_PLAN_REPLY = "There's no plan waiting to lock in. Want me to plan your day?"
NO_PLANNER_REPLY = "I can't plan your day right now. Try again in a moment."
PLAN_DAY_OUT_OF_RANGE_REPLY = (
    "I can only plan a day from today on, up to a year ahead. Tell me which day and I'll plan it."
)


ALARM_TIME_QUESTION = "What time should the alarm ring?"
REMINDER_TIME_QUESTION = "What time should I remind you?"


def _utc_now() -> datetime:
    """The current moment, tz-aware in UTC."""
    return datetime.now(UTC)


_DAY_NAMES = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
]


class ChatError(Exception):
    """Raised when the LLM is unavailable or returns unparseable output."""


class ChatService:
    """
    Conversational router that turns user messages into actions + replies.

    Composes CommitmentService (so we can create commitments + read current
    state) and CalendarService (so query intents can mention meetings).
    """

    def __init__(
        self,
        commitment_service: CommitmentService,
        calendar_service: CalendarService | None = None,
        conversation_repo: ConversationRepository | None = None,
        goal_service: GoalService | None = None,
        day_plan_service: DayPlanService | None = None,
        *,
        clock: Callable[[], datetime] = _utc_now,
    ) -> None:
        self._service = commitment_service
        self._calendar = calendar_service
        # When present, conversation history is loaded from + persisted to the
        # database (server-side, cross-device) instead of relying solely on the
        # client-supplied history. Optional so existing tests/callers still work.
        self._conversation = conversation_repo
        # Optional for the same reason: weekly goals (ADR-0026) are context
        # and actions only when wired; without it goal intents degrade to
        # an honest "couldn't do that" reply.
        self._goals = goal_service
        # Optional like the others: without it plan intents get an honest
        # "can't plan right now" reply (ADR-0040).
        self._planner = day_plan_service
        # The current moment (tz-aware); injectable so tests can chat at a
        # chosen local time, e.g. late evening.
        self._clock = clock

    def handle(self, user_id: UUID, request: ChatRequest) -> ChatResponse:
        """Process one chat message end-to-end, scoped to user_id."""
        user_tz = resolve_timezone(request.timezone)
        now_local = self._clock().astimezone(user_tz)

        # Stale-plan check-in interception (ADR-0017): if the user has any
        # pending "still the plan?" check-ins, the very next message is
        # treated as a reply to them first. Terminal outcomes short-circuit
        # the rest of handle(); 'unrelated' falls through below.
        pending = self._service.list_pending_stale_checks(user_id)
        if pending:
            intercepted = self._handle_stale_check_reply(
                user_id, request, now_local, user_tz, pending
            )
            if intercepted is not None:
                return intercepted

        # Prefer server-persisted history (follows the user across devices);
        # fall back to the client-supplied history when no repo is wired.
        if self._conversation is not None:
            history = self._conversation.recent(user_id, limit=10)
        else:
            history = request.history[-10:]

        user_prompt = self._build_user_prompt(user_id, request, now_local, user_tz, history)

        raw = call_llm(
            system_prompt=SYSTEM_PROMPT,
            user_prompt=user_prompt,
            temperature=settings.llm_intent_temperature,
        )

        if raw is None:
            raise ChatError("LLM unavailable — no provider succeeded")

        result = self._parse_json(raw)
        self._ask_alarm_time(user_id, result, user_tz)
        reminded = self._alarms_as_reminders(user_id, result, now_local, user_tz)

        commitment: CommitmentResponse | None = None
        touched: list[CommitmentResponse] = []  # added or finished, as they are now
        if result.intent == "add_commitment":
            created = self._create_commitments(user_id, result, now_local, user_tz, request.message)
            touched = created
            # Return the first created record for the UI's toast; the client
            # refreshes its list afterward, so all created items appear.
            commitment = created[0] if created else None
        elif result.intent == "modify_commitment":
            commitment = self._modify_commitment(
                user_id, result, now_local, user_tz, request.message
            )

        saved = touched if commitment is None or commitment in touched else [commitment]
        alarms = [c for c in saved if c.kind is CommitmentKind.ALARM]
        reminders = [c for c in saved if c.text in reminded]
        if reminders:
            others = [c for c in saved if c not in reminders]
            result.reply = reminder_confirmation(reminders, others, now_local, user_tz)
        else:
            result.reply = self._with_alarms(result, saved, alarms, now_local, user_tz)

        # Before the plan step: a drop aimed at the pending plan becomes plan_day.
        closed: list[CommitmentResponse] | None = None
        if result.intent == "close_commitment":
            closed, touched = self._apply_close_intent(user_id, request, result, user_tz)

        goal: GoalResponse | None = None
        if result.intent in ("add_goal", "log_goal"):
            goal = self._apply_goal_intent(user_id, result, user_tz)
            if goal is None:
                result.reply = self._goal_fallback_reply(result.intent)

        plan, locked_in = self._apply_plan_intent(user_id, request, result, history, now_local)

        follow_ups = [c for c in touched if c.follow_up_questions]
        result.reply = self._with_next_days(result.reply, touched, follow_ups, user_tz)

        # Persist this exchange so it's part of future context.
        if self._conversation is not None:
            self._conversation.append(user_id, "user", request.message)
            self._conversation.append(user_id, "assistant", result.reply)

        return ChatResponse(
            reply=result.reply,
            intent=result.intent,
            commitment=commitment,
            follow_ups=follow_ups,
            alarms=alarms,
            goal=goal,
            closed=closed,
            close_action=result.close_action if closed else None,
            plan=plan,
            locked_in=locked_in,
            clarify_kind=result.clarify_kind if result.intent == "clarify" else None,
            clarify_options=result.clarify_options if result.intent == "clarify" else None,
        )

    def lock_plan(self, user_id: UUID, request: PlanLockRequest) -> PlanLockResult:
        """
        Lock in a proposed day plan from the plan card's button (ADR-0040).

        Saves the task blocks through DayPlanService and records the
        exchange in the conversation, as if the user had said "Lock it in".

        Args:
            user_id: The signed-in user.
            request: The proposal as the client holds it, and its timezone.

        Returns:
            What was saved, with a spoken-friendly reply.

        Raises:
            ChatError: If no planner is wired.
        """
        if self._planner is None:
            raise ChatError("day planner not configured")
        result = self._planner.lock_in(user_id, request.blocks, resolve_timezone(request.timezone))
        if self._conversation is not None:
            self._conversation.append(user_id, "user", LOCK_IN_MESSAGE)
            self._conversation.append(user_id, "assistant", result.reply)
        return result

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _apply_plan_intent(
        self,
        user_id: UUID,
        request: ChatRequest,
        result: _ChatIntentResult,
        history: list[ChatTurn],
        now_local: datetime,
    ) -> tuple[list[PlanBlock] | None, PlanLockResult | None]:
        """
        Propose or lock in a day plan for a plan_day / confirm_plan turn.

        Replaces result.reply with the planner's (or an honest fallback),
        and downgrades the intent to 'general' when nothing could be done.

        Returns:
            (plan, locked_in): the proposal for plan_day (None when the
            planner proposed nothing), and what was saved for confirm_plan.

        Raises:
            ChatError: If the planning LLM call fails.
        """
        if result.intent not in ("plan_day", "confirm_plan"):
            return None, None
        if self._planner is None:
            logger.warning("%s intent but no DayPlanService wired", result.intent)
            result.intent, result.reply = "general", NO_PLANNER_REPLY
            return None, None
        if result.intent == "confirm_plan":
            if not request.pending_plan:
                result.intent, result.reply = "general", NO_PENDING_PLAN_REPLY
                return None, None
            user_tz = now_local.tzinfo
            assert isinstance(user_tz, ZoneInfo)
            locked = self._planner.lock_in(user_id, request.pending_plan, user_tz)
            result.reply = locked.reply
            return None, locked
        target = self._plan_date(request, result, now_local)
        if target is None:
            result.intent, result.reply = "general", PLAN_DAY_OUT_OF_RANGE_REPLY
            return None, None
        try:
            reply, blocks = self._planner.propose(
                user_id, request.message, history, request.pending_plan, now_local, target
            )
        except DayPlanError as e:
            raise ChatError(str(e)) from e
        result.reply = reply or result.reply
        proposed = any(b.kind != "fixed" for b in blocks)
        return (blocks if proposed else None), None

    @staticmethod
    def _plan_date(
        request: ChatRequest, result: _ChatIntentResult, now_local: datetime
    ) -> date | None:
        """
        The day a plan_day turn plans (see date_resolution.plan_target_date).

        Args:
            request: The chat request (message and any pending plan).
            result: The intent call's result, with its plan_date.
            now_local: The current moment in the user's timezone.

        Returns:
            The user's local date to plan, or None if it can't be planned.
        """
        user_tz = now_local.tzinfo
        assert isinstance(user_tz, ZoneInfo)
        pending_day = ChatService._pending_plan_day(request.pending_plan, user_tz)
        return plan_target_date(result.plan_date, request.message, pending_day, now_local)

    @staticmethod
    def _pending_plan_day(plan: list[PlanBlock] | None, user_tz: ZoneInfo) -> date | None:
        """The local day of the plan awaiting confirmation (its first task or break)."""
        proposed = [b for b in plan or [] if b.kind != "fixed"] or list(plan or [])
        if not proposed:
            return None
        return to_user_date(min(b.start for b in proposed), user_tz)

    @staticmethod
    def _format_pending_plan(plan: list[PlanBlock] | None, user_tz: ZoneInfo) -> str:
        """The plan awaiting confirmation, for the intent call's context."""
        proposed = sorted((b for b in plan or [] if b.kind != "fixed"), key=lambda b: b.start)
        if not proposed:
            return "  (none)"
        day = proposed[0].start.astimezone(user_tz)
        lines = [f"  (for {day.strftime('%A')}, {day.date().isoformat()})"]
        lines += [
            f"  - {b.start.astimezone(user_tz).strftime('%H:%M')} {b.text}"
            + (" (break)" if b.kind == "break" else "")
            for b in proposed
        ]
        return "\n".join(lines)

    def _build_user_prompt(
        self,
        user_id: UUID,
        request: ChatRequest,
        now_local: datetime,
        user_tz: ZoneInfo,
        history: list[ChatTurn],
    ) -> str:
        """
        Build the user prompt. `now_local` is the current moment rendered in
        the user's timezone, so 'today', 'tonight', and the date table are all
        anchored to the user's wall clock rather than the server's. `history`
        is the recent conversation (DB-backed when available, else client-sent),
        oldest-first.
        """
        day_names = _DAY_NAMES
        date_table = self._build_date_lookup(now_local)

        # Current local clock time, e.g. "4:42 PM" — lets the LLM resolve
        # "in 30 minutes", "tonight at 7", "in an hour" correctly.
        now_time = now_local.strftime("%I:%M %p").lstrip("0")

        # Pull current state for query intent — scoped to this user.
        open_items = self._service.list(user_id, status=CommitmentStatus.OPEN)
        today_date = now_local.date()

        # due_at is stored UTC-aware; bucket and display it in the user's
        # timezone (to_user_date), not the server's/UTC — same reasoning as
        # BriefingService._bucket_commitments (ADR-0023 follow-up).
        today_open = [
            c for c in open_items if commitment_day(c.due_at, c.due_on, user_tz) == today_date
        ]
        overdue = [
            c
            for c in open_items
            if (day := commitment_day(c.due_at, c.due_on, user_tz)) and day < today_date
        ]

        open_list = self._format_commitment_list(today_open, user_tz) if today_open else "  (none)"
        overdue_list = self._format_commitment_list(overdue, user_tz) if overdue else "  (none)"
        # ALL open commitments (not just today/overdue) with their ids, so
        # modify_commitment can reference any of them, not just what's due soon.
        editable_list = (
            self._format_editable_list(open_items, user_tz) if open_items else "  (none)"
        )

        # Today's calendar events
        events_list = "  (none)"
        events_count = 0
        if self._calendar is not None:
            events = self._calendar.list_today(today_date)
            events_count = len(events)
            if events:
                lines = []
                for e in events:
                    time_str = e.start_at.astimezone(user_tz).strftime("%I:%M %p").lstrip("0")
                    lines.append(f"  - {time_str} {e.title}")
                events_list = "\n".join(lines)

        # Recent conversation — format each turn as "User: ..." / "Assistant: ..."
        if history:
            convo_lines = []
            for turn in history[-10:]:  # cap at last 10 turns
                speaker = "User" if turn.role == "user" else "Assistant"
                convo_lines.append(f"  {speaker}: {turn.content}")
            conversation = "\n".join(convo_lines)
        else:
            conversation = "  (no prior turns)"

        return USER_TEMPLATE.format(
            now_time=now_time,
            today_name=day_names[now_local.weekday()],
            today_date=now_local.date().isoformat(),
            date_table=date_table,
            open_count=len(today_open),
            open_list=open_list,
            overdue_count=len(overdue),
            overdue_list=overdue_list,
            editable_list=editable_list,
            goals_list=self._format_goals(user_id, user_tz),
            pending_plan=self._format_pending_plan(request.pending_plan, user_tz),
            events_count=events_count,
            events_list=events_list,
            conversation=conversation,
            message=request.message,
        )

    @staticmethod
    def _format_commitment_list(commitments: list[CommitmentResponse], user_tz: ZoneInfo) -> str:
        lines = []
        for c in commitments:
            if c.due_at:
                time_str = c.due_at.astimezone(user_tz).strftime("%I:%M %p").lstrip("0")
                lines.append(f"  - {c.text} (due {time_str}{ChatService._block_suffix(c)})")
            else:
                lines.append(f"  - {c.text}")
        return "\n".join(lines)

    @staticmethod
    def _block_suffix(commitment: CommitmentResponse) -> str:
        """
        ", 90 min, focus"-style suffix describing a commitment's timed block
        (ADR-0027) for the prompt context; '' when it has neither field.
        """
        parts = []
        if commitment.duration_minutes is not None:
            parts.append(f"{commitment.duration_minutes} min")
        if commitment.focus:
            parts.append("focus")
        return "".join(f", {p}" for p in parts)

    @staticmethod
    def _format_editable_list(commitments: list[CommitmentResponse], user_tz: ZoneInfo) -> str:
        """Every open commitment with its id, for modify_commitment and
        close_commitment to target. Unlike _format_commitment_list
        (today/overdue only), this covers ALL open commitments — an edit
        isn't limited to what's due soon. A kind other than todo is named
        (ADR-0041), so "cancel my meeting with Sam" can find the meeting."""
        lines = []
        for c in commitments:
            rec = ChatService._repeat_suffix(c)
            kind = f", kind={c.kind.value}" if c.kind != CommitmentKind.TODO else ""
            if c.due_at:
                dt_str = c.due_at.astimezone(user_tz).strftime("%Y-%m-%dT%H:%M:%S")
                lines.append(
                    f'  - id={c.id} "{c.text}" due {dt_str}'
                    f"{ChatService._block_suffix(c)}{rec}{kind}"
                )
            elif c.due_on:
                lines.append(
                    f'  - id={c.id} "{c.text}" on {c.due_on.isoformat()} (a day, no time){rec}{kind}'
                )
            else:
                lines.append(f'  - id={c.id} "{c.text}" (no due date){rec}{kind}')
        return "\n".join(lines)

    @staticmethod
    def _repeat_suffix(commitment: CommitmentResponse) -> str:
        """ ", repeat_every_days=4, done 2 times"-style suffix; '' for a one-off."""
        if commitment.repeat_every_days is not None:
            return (
                f", repeat_every_days={commitment.repeat_every_days}"
                f", done {commitment.times_done} times"
            )
        if commitment.recurrence is Recurrence.NONE:
            return ""
        return f", recurrence={commitment.recurrence.value}"

    def _format_goals(self, user_id: UUID, user_tz: ZoneInfo) -> str:
        """Active weekly goals with ids and this week's progress, for the prompt."""
        goals = self._goals.list(user_id, user_tz) if self._goals is not None else []
        if not goals:
            return "  (none)"
        return "\n".join(
            f'  - id={g.id} "{g.text}" {g.done_this_week} of {g.target_count} this week, '
            f"{g.days_left} day{'s' if g.days_left != 1 else ''} left"
            for g in goals
        )

    # ------------------------------------------------------------------
    # Weekly goals (ADR-0026)
    # ------------------------------------------------------------------

    def _apply_goal_intent(
        self, user_id: UUID, result: _ChatIntentResult, user_tz: ZoneInfo
    ) -> GoalResponse | None:
        """
        Create, re-target, or log progress on a goal per the LLM's result.

        Returns:
            The goal after the change, or None when nothing could be applied
            (no goal service wired, missing/unknown id, unusable numbers).
        """
        if self._goals is None:
            logger.warning("%s intent but no GoalService wired; skipping", result.intent)
            return None
        target_id = self._parse_goal_id(result.target_goal_id)
        if result.intent == "log_goal":
            if target_id is None:
                return None
            amount = max(1, min(settings.goal_max_log_amount, int(result.amount or 1)))
            return self._goals.log(user_id, target_id, amount, user_tz)
        return self._create_or_retarget_goal(user_id, result, target_id, user_tz)

    def _create_or_retarget_goal(
        self,
        user_id: UUID,
        result: _ChatIntentResult,
        target_id: UUID | None,
        user_tz: ZoneInfo,
    ) -> GoalResponse | None:
        """add_goal: new goal, or a new weekly target for an existing one."""
        assert self._goals is not None
        count = result.target_count
        if count is None or not 1 <= count <= settings.goal_max_target:
            logger.warning("add_goal with unusable target_count %r; skipping", count)
            return None
        if target_id is not None:
            return self._goals.update(user_id, target_id, GoalUpdate(target_count=count), user_tz)
        text = (result.goal_text or result.text or "").strip()[:200]
        if not text:
            logger.warning("add_goal had no goal_text; skipping")
            return None
        return self._goals.create(user_id, GoalCreate(text=text, target_count=count), user_tz)

    @staticmethod
    def _parse_goal_id(raw: str | None) -> UUID | None:
        """The LLM's target_goal_id as a UUID, or None if absent/garbled."""
        if not raw:
            return None
        try:
            return UUID(raw)
        except ValueError:
            logger.warning("goal intent returned a non-UUID id: %r", raw)
            return None

    @staticmethod
    def _goal_fallback_reply(intent: str) -> str:
        """Honest reply when a goal intent couldn't be applied."""
        if intent == "log_goal":
            return "I couldn't tell which weekly goal that counts toward — which one should I add it to?"
        return "I couldn't set that goal up — how many times a week, and for what?"

    @staticmethod
    def _strip_code_fences(raw: str) -> str:
        """Strip a leading/trailing ```-fence, if present, from an LLM reply."""
        cleaned = raw.strip()
        if cleaned.startswith("```"):
            cleaned = cleaned.split("\n", 1)[1] if "\n" in cleaned else cleaned[3:]
            cleaned = cleaned.rsplit("```", 1)[0]
        return cleaned

    @staticmethod
    def _parse_json(raw: str) -> _ChatIntentResult:
        """Strip markdown fences, parse JSON, validate against schema."""
        cleaned = ChatService._strip_code_fences(raw)

        try:
            data = json.loads(cleaned)
        except json.JSONDecodeError as e:
            logger.warning(f"Chat LLM returned non-JSON: {raw!r}")
            raise ChatError(f"LLM output was not valid JSON: {e}") from e

        try:
            return _ChatIntentResult(**data)
        except Exception as e:
            logger.warning(f"Chat LLM returned malformed structured output: {data!r}")
            raise ChatError(f"LLM output missing required fields: {e}") from e

    @staticmethod
    def _build_date_lookup(now_local: datetime) -> str:
        """14-day date lookup table (today + 13 more), same as the standalone parser (ADR 0003)."""
        lookup_lines = []
        for i in range(14):
            d = now_local + timedelta(days=i)
            marker = " (today)" if i == 0 else " (tomorrow)" if i == 1 else ""
            lookup_lines.append(f"  {d.date().isoformat()} — {_DAY_NAMES[d.weekday()]}{marker}")
        return "\n".join(lookup_lines)

    # ------------------------------------------------------------------
    # Stale-plan check-in interception (ADR-0017)
    # ------------------------------------------------------------------

    def _handle_stale_check_reply(
        self,
        user_id: UUID,
        request: ChatRequest,
        now_local: datetime,
        user_tz: ZoneInfo,
        pending: list[CommitmentResponse],
    ) -> ChatResponse | None:
        """
        Intercept the user's reply to one or more pending stale-plan check-ins.

        Runs one small dedicated LLM call to classify the reply, applies the
        outcome to every pending commitment, and acknowledges each so this
        interception fires at most once per check-in.

        Returns:
            A ChatResponse for a terminal outcome (still_valid / abandon /
            reschedule), or None when the LLM is unavailable, unparseable,
            or the outcome is 'unrelated' — in all of those cases the
            caller falls through to the normal chat pipeline for the same
            message.
        """
        user_prompt = self._build_stale_check_prompt(request.message, now_local, pending)

        raw = call_llm(
            system_prompt=STALE_CHECK_SYSTEM_PROMPT,
            user_prompt=user_prompt,
            temperature=settings.llm_intent_temperature,
        )
        if raw is None:
            logger.warning("stale-check reply LLM unavailable; leaving check-ins pending")
            return None

        try:
            result = self._parse_stale_check_json(raw)
        except ChatError as e:
            logger.warning(f"stale-check reply parse failed: {e}; leaving check-ins pending")
            return None

        if result.outcome == "unrelated":
            for c in pending:
                self._service.acknowledge_stale_check(user_id, c.id)
            return None

        for c in pending:
            resolved = self._apply_stale_check_outcome(user_id, c, result, user_tz)
            if resolved:
                self._service.acknowledge_stale_check(user_id, c.id)
            # else: a reschedule with no extractable time is left pending
            # (not acknowledged) so the user's actual next reply gets a
            # real chance to give one, instead of the check-in silently
            # closing with due_at never having moved.

        if self._conversation is not None:
            self._conversation.append(user_id, "user", request.message)
            self._conversation.append(user_id, "assistant", result.reply)

        return ChatResponse(reply=result.reply, intent="general", commitment=None)

    def _apply_stale_check_outcome(
        self,
        user_id: UUID,
        commitment: CommitmentResponse,
        result: _StaleCheckReplyResult,
        user_tz: ZoneInfo,
    ) -> bool:
        """
        Apply a classified stale-check outcome to one pending commitment.

        still_valid: no state change. abandon: mark abandoned — a choice
        the user made, never framed as a failure. reschedule: move due_at
        if the LLM extracted a new time; never guess at a time the user
        didn't give.

        Returns:
            True if this outcome is resolved and the check-in should be
            acknowledged (still_valid, abandon, or reschedule-with-a-time).
            False for a reschedule with no extractable time — that's not
            resolved, just deferred: the caller must NOT acknowledge, so
            the user's next reply gets a real chance to supply one instead
            of the check-in silently closing with due_at never having
            moved (the prompt's reply text asks for the time explicitly
            in this case — see stale_check_reply.py).
        """
        if result.outcome == "abandon":
            self._service.update(
                user_id, commitment.id, CommitmentUpdate(status=CommitmentStatus.ABANDONED)
            )
            return True
        elif result.outcome == "reschedule":
            new_due = self._parse_due_at(result.new_due_at, user_tz)
            if new_due is not None:
                self._service.update(user_id, commitment.id, CommitmentUpdate(due_at=new_due))
                return True
            return False
        return True  # still_valid

    @staticmethod
    def _build_stale_check_prompt(
        message: str, now_local: datetime, pending: list[CommitmentResponse]
    ) -> str:
        """Build the user prompt for the stale-check reply classifier."""
        pending_list = "\n".join(f"  - {c.text}" for c in pending)
        return STALE_CHECK_USER_TEMPLATE.format(
            now_time=now_local.strftime("%I:%M %p").lstrip("0"),
            today_name=_DAY_NAMES[now_local.weekday()],
            today_date=now_local.date().isoformat(),
            date_table=ChatService._build_date_lookup(now_local),
            pending_list=pending_list,
            message=message,
        )

    @staticmethod
    def _parse_stale_check_json(raw: str) -> _StaleCheckReplyResult:
        """Strip markdown fences, parse JSON, validate against the stale-check schema."""
        cleaned = ChatService._strip_code_fences(raw)

        try:
            data = json.loads(cleaned)
        except json.JSONDecodeError as e:
            logger.warning(f"stale-check LLM returned non-JSON: {raw!r}")
            raise ChatError(f"stale-check LLM output was not valid JSON: {e}") from e

        try:
            return _StaleCheckReplyResult(**data)
        except Exception as e:
            logger.warning(f"stale-check LLM returned malformed structured output: {data!r}")
            raise ChatError(f"stale-check LLM output missing required fields: {e}") from e

    def _create_commitments(
        self,
        user_id: UUID,
        result: _ChatIntentResult,
        now_local: datetime,
        user_tz: ZoneInfo,
        message: str,
    ) -> list[CommitmentResponse]:
        """
        For add_commitment intents, persist one OR many commitments.

        When the LLM returns `items` (multiple commitments in one message),
        each is created. Otherwise the single text/due_at pair is used. An
        item with empty text is skipped rather than failing the whole turn.

        Returns the created records (may be empty if nothing was usable).
        """
        # Normalize the single-add shape into the same draft shape as items.
        if result.items:
            drafts = result.items
        elif result.text:
            drafts = [
                CommitmentDraft(
                    text=result.text,
                    due_at=result.due_at,
                    recurrence=result.recurrence,
                    due_on=result.due_on,
                    repeat_every_days=result.repeat_every_days,
                    reminder_lead_minutes=result.reminder_lead_minutes or 0,
                    reminder_phrase=result.reminder_phrase,
                    duration_minutes=result.duration_minutes,
                    focus=result.focus,
                    kind=result.kind,
                )
            ]
        else:
            logger.warning("add_commitment intent had no text/items; skipping create")
            return []

        created: list[CommitmentResponse] = []
        for draft in drafts:
            payload = self._draft_to_create(draft, user_tz, message)
            if payload is not None:
                created.append(self._service.create(user_id, payload, user_tz, now_local))
        return created

    def _draft_to_create(
        self, draft: CommitmentDraft, user_tz: ZoneInfo, message: str
    ) -> CommitmentCreate | None:
        """
        Validate one LLM draft into a CommitmentCreate, or None if unusable.

        A follow-up, or anything every N days, keeps a time only if the user gave one (ADR-0049), so the
        9am the LLM fills in for a bare date becomes just the day.

        Args:
            draft: One extracted commitment (single add or an `items` entry).
            user_tz: The user's timezone, for resolving the naive due_at.
            message: What the user said.

        Returns:
            The create payload, or None when the draft has no text.
        """
        text = (draft.text or "").strip()
        if not text:
            return None
        kind = parse_kind(draft.kind)
        today = self._clock().astimezone(user_tz).date()
        due_on = parse_due_on(draft.due_on, today)
        is_alarm = kind is CommitmentKind.ALARM
        # The service moves an alarm whose time has passed to the next such time.
        parse_due = self._resolve_due_at if is_alarm else self._parse_due_at
        due_at = parse_due(draft.due_at, user_tz)
        repeat_days = parse_repeat_days(draft.repeat_every_days)
        if is_follow_up(text, kind):
            kind = CommitmentKind.FOLLOW_UP
        if kind is CommitmentKind.FOLLOW_UP or (repeat_days is not None and not is_alarm):
            unasked_day = self._unasked_day(draft.due_at, message, user_tz)
            if unasked_day is not None:
                due_on, due_at = due_on or unasked_day, None
        # A lead time only makes sense with a due time; clamp to 0..1440.
        lead = max(0, min(1440, int(draft.reminder_lead_minutes or 0))) if due_at else 0
        return CommitmentCreate(
            text=text,
            due_at=due_at,
            due_on=due_on,
            recurrence=self._parse_recurrence(draft.recurrence),
            repeat_every_days=repeat_days,
            reminder_lead_minutes=lead,
            reminder_phrase=(draft.reminder_phrase or "").strip() or None,
            duration_minutes=parse_duration_minutes(draft.duration_minutes, due_at),
            focus=parse_focus(draft.focus),
            kind=kind,
        )

    # ------------------------------------------------------------------
    # Alarms (ADR-0050)
    # ------------------------------------------------------------------

    def _ask_alarm_time(self, user_id: UUID, result: _ChatIntentResult, user_tz: ZoneInfo) -> None:
        """
        Turn a request for an alarm with no usable time into a question.

        Nothing is saved then; the user's answer comes back with the
        conversation, so the LLM can add what they asked for.

        Args:
            user_id: The user.
            result: The parsed LLM result; its intent and reply may be rewritten.
            user_tz: The user's timezone.
        """
        drafts: list[CommitmentDraft | _ChatIntentResult] = []
        if result.intent == "add_commitment":
            drafts = list(result.items) if result.items else [result]
        elif result.intent == "modify_commitment" and not self._has_time(user_id, result):
            drafts = [result]
        timeless = any(
            parse_kind(d.kind) is CommitmentKind.ALARM
            and self._resolve_due_at(d.due_at, user_tz) is None
            for d in drafts
        )
        if not timeless:
            return
        question = ALARM_TIME_QUESTION if settings.alarms_enabled else REMINDER_TIME_QUESTION
        result.intent, result.reply = "clarify", question
        result.clarify_kind, result.clarify_options = "time", None

    def _alarms_as_reminders(
        self, user_id: UUID, result: _ChatIntentResult, now_local: datetime, user_tz: ZoneInfo
    ) -> set[str]:
        """
        While alarms are switched off, make each new one a plain reminder.

        It keeps the alarm's rule for when: a time already past means the next
        such time. Changing an alarm saved before is left alone.

        Args:
            user_id: The user.
            result: The parsed LLM result; what it marked is rewritten.
            now_local: When the message arrived.
            user_tz: The user's timezone.

        Returns:
            The texts of what is now a reminder; empty when nothing was marked.
        """
        if settings.alarms_enabled:
            return set()
        if result.intent == "modify_commitment":
            return self._edit_as_reminder(user_id, result, now_local, user_tz)
        if result.intent != "add_commitment":
            return set()
        marked = [
            d for d in (result.items or [result]) if parse_kind(d.kind) is CommitmentKind.ALARM
        ]
        for draft in marked:
            self._as_reminder(draft, self._parse_recurrence(draft.recurrence), now_local, user_tz)
        return {(draft.text or "").strip() for draft in marked}

    def _edit_as_reminder(
        self, user_id: UUID, result: _ChatIntentResult, now_local: datetime, user_tz: ZoneInfo
    ) -> set[str]:
        """_alarms_as_reminders for an edit that would turn something into an alarm."""
        existing = self._target(user_id, result)
        if parse_kind(result.kind) is not CommitmentKind.ALARM or existing is None:
            return set()
        if existing.kind is CommitmentKind.ALARM:
            return set()
        if result.due_at is None and result.due_on is None and existing.due_at is not None:
            result.due_at = existing.due_at.isoformat()
        recurrence = (
            self._parse_recurrence(result.recurrence) if result.recurrence else existing.recurrence
        )
        self._as_reminder(result, recurrence, now_local, user_tz)
        return {(result.text or existing.text).strip()}

    def _as_reminder(
        self,
        draft: CommitmentDraft | _ChatIntentResult,
        recurrence: Recurrence,
        now_local: datetime,
        user_tz: ZoneInfo,
    ) -> None:
        """Rewrite one marked draft as a reminder exactly at its time, or the next such time."""
        draft.kind = CommitmentKind.REMINDER.value
        draft.reminder_lead_minutes, draft.duration_minutes, draft.focus = 0, None, False
        due_at = self._resolve_due_at(draft.due_at, user_tz)
        if due_at is not None:
            draft.due_at = next_ring(due_at, recurrence, now_local, user_tz).isoformat()

    def _target(self, user_id: UUID, result: _ChatIntentResult) -> CommitmentResponse | None:
        """The commitment a modify_commitment names, or None."""
        try:
            return self._service.get(user_id, UUID(result.target_commitment_id or ""))
        except ValueError:
            return None

    def _has_time(self, user_id: UUID, result: _ChatIntentResult) -> bool:
        """Whether the commitment a modify_commitment names already has a time."""
        existing = self._target(user_id, result)
        return existing is not None and existing.due_at is not None

    @staticmethod
    def _with_alarms(
        result: _ChatIntentResult,
        saved: list[CommitmentResponse],
        alarms: list[CommitmentResponse],
        now_local: datetime,
        user_tz: ZoneInfo,
    ) -> str:
        """
        The reply, with what it says about alarms taken from the saved ones.

        Args:
            result: The parsed LLM result.
            saved: Everything this turn added or changed.
            alarms: The alarms among them.
            now_local: When the message arrived.
            user_tz: The user's timezone.

        Returns:
            The confirmation alone when only alarms were set, else the LLM's
            reply followed by it. A changed alarm that rings when it did
            before (a rename), or whose time has come already, keeps the
            LLM's reply.
        """
        renamed = result.intent == "modify_commitment" and not (
            result.due_at
            or result.due_on
            or result.kind
            or result.recurrence
            or result.repeat_every_days
        )
        if renamed or not any(a.due_at and a.due_at > now_local for a in alarms):
            return result.reply
        confirmation = alarm_confirmation(alarms, now_local, user_tz)
        return confirmation if len(alarms) == len(saved) else f"{result.reply} {confirmation}"

    def _modify_commitment(
        self,
        user_id: UUID,
        result: _ChatIntentResult,
        now_local: datetime,
        user_tz: ZoneInfo,
        message: str,
    ) -> CommitmentResponse | None:
        """
        For modify_commitment intents, apply only the field(s) the LLM
        actually returned to the target commitment. target_commitment_id
        must reference an open commitment the user owns — anything else
        (missing id, wrong user, id for a done/abandoned commitment) is
        treated as a no-op rather than raising, since a hallucinated or
        stale id shouldn't crash the turn.
        """
        if not result.target_commitment_id:
            logger.warning("modify_commitment intent had no target_commitment_id; skipping")
            return None

        try:
            target_id = UUID(result.target_commitment_id)
        except ValueError:
            logger.warning(
                f"modify_commitment returned a non-UUID id: {result.target_commitment_id!r}"
            )
            return None

        existing = self._service.get(user_id, target_id)
        if existing is None or existing.status != CommitmentStatus.OPEN:
            logger.warning(f"modify_commitment target not found or not open: {target_id}")
            return None

        changes: dict = {}
        if result.text:
            changes["text"] = result.text.strip()
        changes.update(self._when_changes(result, existing, now_local, user_tz, message))
        repeat_days = parse_repeat_days(result.repeat_every_days)
        if repeat_days is not None:
            changes["repeat_every_days"] = repeat_days
        elif result.recurrence:
            changes["recurrence"] = self._parse_recurrence(result.recurrence)
        if result.reminder_lead_minutes is not None and (result.due_at or existing.due_at):
            changes["reminder_lead_minutes"] = max(0, min(1440, int(result.reminder_lead_minutes)))
        if result.reminder_phrase:
            changes["reminder_phrase"] = result.reminder_phrase.strip()
        changes.update(self._block_changes(result, existing, changes.get("due_at")))

        if not changes:
            logger.warning(f"modify_commitment for {target_id} had no fields to change; skipping")
            return existing

        return self._service.update(
            user_id, target_id, CommitmentUpdate(**changes), user_tz, now_local
        )

    def _when_changes(
        self,
        result: _ChatIntentResult,
        existing: CommitmentResponse,
        now_local: datetime,
        user_tz: ZoneInfo,
        message: str,
    ) -> dict:
        """
        The new time or day a modify_commitment asks for.

        Naming only a day moves the item to that day: one with a time keeps
        its local clock time, and a day task, or what this edit makes one,
        has none (ADR-0049). clear_time drops the time of a follow-up or
        every-N-days item, which stays on the day named or the one it had.
        An alarm's time may come back already past: the service moves it on.

        Args:
            result: The parsed LLM result.
            existing: The commitment before the edit.
            now_local: When the message arrived.
            user_tz: The user's timezone.
            message: What the user said.

        Returns:
            {"due_at": ...}, {"due_on": ...}, or {} when neither changes.
        """
        day = None
        today = now_local.date()
        belongs_to_day = (
            existing.due_on is not None
            or existing.kind is CommitmentKind.FOLLOW_UP
            or existing.repeat_every_days is not None
            or parse_kind(result.kind) is CommitmentKind.FOLLOW_UP
            or parse_repeat_days(result.repeat_every_days) is not None
        )
        is_alarm = (parse_kind(result.kind) or existing.kind) is CommitmentKind.ALARM
        if is_alarm and (alarm_at := self._resolve_due_at(result.due_at, user_tz)) is not None:
            return {"due_at": alarm_at}
        if belongs_to_day and result.clear_time is True:
            due_at = self._parse_due_at(result.due_at, user_tz) or existing.due_at
            day = parse_due_on(result.due_on, today) or (
                to_user_date(due_at, user_tz) if due_at is not None else existing.due_on
            )
            return {"due_on": day} if day is not None else {}
        if belongs_to_day:
            day = self._unasked_day(result.due_at, message, user_tz, current=existing.due_at)
        if day is None:
            new_due = self._parse_due_at(result.due_at, user_tz)
            if new_due is not None:
                return {"due_at": new_due}
            day = parse_due_on(result.due_on, today)
        if day is None:
            return {}
        if existing.due_at is not None:
            moved = at_same_time(existing.due_at, day, user_tz)
            return {"due_at": moved if is_alarm else max(moved, self._clock())}
        return {"due_on": day}

    @staticmethod
    def _block_changes(
        result: _ChatIntentResult,
        existing: CommitmentResponse,
        new_due_at: datetime | None,
    ) -> dict:
        """
        The timed-block field changes (ADR-0027) a modify_commitment asks for.

        A null duration_minutes/focus means "leave unchanged", so only the
        fields the LLM actually set are returned. A new duration is checked
        against the start the commitment will have after this edit.

        Args:
            result: The parsed LLM result.
            existing: The commitment before the edit.
            new_due_at: The due_at this same edit sets, if any.

        Returns:
            A dict of CommitmentUpdate fields to apply (possibly empty).
        """
        changes: dict = {}
        duration = parse_duration_minutes(result.duration_minutes, new_due_at or existing.due_at)
        if duration is not None:
            changes["duration_minutes"] = duration
        if result.focus is not None:
            changes["focus"] = parse_focus(result.focus)
        kind = parse_kind(result.kind)
        if kind is not None and kind != existing.kind:
            changes["kind"] = kind
        return changes

    # ------------------------------------------------------------------
    # Close / delete (ADR-0043)
    # ------------------------------------------------------------------

    def _apply_close_intent(
        self,
        user_id: UUID,
        request: ChatRequest,
        result: _ChatIntentResult,
        user_tz: ZoneInfo,
    ) -> tuple[list[CommitmentResponse] | None, list[CommitmentResponse]]:
        """
        Mark done, abandon, or hard-delete the commitments the LLM named.

        While a day plan awaits confirmation, a drop or delete aimed at one
        of its tasks (or at nothing on the open list, like a task the plan
        made up) is a change to the plan, so the intent becomes plan_day and
        nothing is closed. Otherwise, when nothing could be closed, the reply
        is replaced with an honest one.

        Args:
            user_id: Owner; every target is scoped to them.
            request: The chat request, for its pending plan.
            result: Parsed LLM output with target id(s) and close_action.
                Its intent and reply may be rewritten.
            user_tz: The user's timezone, for the day it was done on.

        Returns:
            (closed, updated): each commitment that was closed, as it was
            before the change (None when nothing was), and those that still
            exist as they are after it.
        """
        result.close_action = action = self._close_action(result.close_action)
        targets = self._close_targets(user_id, result)
        if self._is_plan_adjustment(request.pending_plan, action, targets):
            logger.info("close_commitment while a plan is pending; adjusting the plan instead")
            result.intent, result.plan_date = "plan_day", None
            return None, []
        if action is None:
            logger.warning("close_commitment intent had no close_action; skipping")
        closed: list[CommitmentResponse] = []
        updated: list[CommitmentResponse] = []
        for target in targets if action else []:
            changed, after = self._apply_close(user_id, target.id, action, user_tz)
            if changed:
                closed.append(target)
            if after is not None:
                updated.append(after)
        if not closed:
            result.reply = self._close_fallback_reply()
            return None, []
        return closed, updated

    def _close_targets(self, user_id: UUID, result: _ChatIntentResult) -> list[CommitmentResponse]:
        """
        The user's open commitments among the LLM's target ids.

        Args:
            user_id: Owner; another user's id is never returned.
            result: Parsed LLM output with the target id(s).

        Returns:
            The matching open commitments, in the order named; unknown,
            closed, and other users' ids are skipped.
        """
        targets: list[CommitmentResponse] = []
        for target_id in self._close_target_ids(result):
            existing = self._service.get(user_id, target_id)
            if existing is None or existing.status != CommitmentStatus.OPEN:
                logger.warning("close_commitment target not found or not open: %s", target_id)
                continue
            targets.append(existing)
        return targets

    @staticmethod
    def _is_plan_adjustment(
        pending_plan: list[PlanBlock] | None,
        action: CloseAction | None,
        targets: list[CommitmentResponse],
    ) -> bool:
        """
        True when a close_commitment turn is really a change to the pending plan.

        "Drop the emails" while a plan is waiting means take it out of the
        plan, not abandon the todo the plan was giving a time to. A finished
        item ("I did the report") is still marked done, and a timed item the
        plan only shows (a fixed block, like a meeting) is still closed.

        Args:
            pending_plan: The plan awaiting confirmation, if any.
            action: The close action the LLM chose.
            targets: The open commitments the LLM named.

        Returns:
            True if there is a pending plan, the action isn't 'done', and no
            target applies or a target is one of the plan's task blocks.
        """
        if not pending_plan or action == "done":
            return False
        planned = {b.commitment_id for b in pending_plan if b.kind == "task" and b.commitment_id}
        return not targets or any(c.id in planned for c in targets)

    @staticmethod
    def _close_action(raw: Any) -> CloseAction | None:
        """
        The LLM's close_action if it is a known one.

        Args:
            raw: The raw close_action value from the LLM.

        Returns:
            'done', 'abandoned', or 'deleted'; None for anything else.
        """
        if raw in get_args(CloseAction):
            return raw
        if raw is not None:
            logger.warning("close_commitment returned an unknown close_action: %r", raw)
        return None

    @staticmethod
    def _close_target_ids(result: _ChatIntentResult) -> list[UUID]:
        """
        The LLM's target id(s) as distinct UUIDs, garbled ones dropped.

        Accepts the list field or the single-id field (models sometimes
        reuse modify_commitment's shape), capped at chat_max_close_targets.

        Args:
            result: Parsed LLM output.

        Returns:
            Up to chat_max_close_targets distinct ids, in the order named.
        """
        raw = result.target_commitment_ids
        if isinstance(raw, str):
            raw = [raw]
        raw_ids = list(raw) if isinstance(raw, list) else []
        if result.target_commitment_id:
            raw_ids.append(result.target_commitment_id)
        ids: list[UUID] = []
        for raw in raw_ids:
            try:
                parsed = UUID(raw)
            except (ValueError, TypeError, AttributeError):
                logger.warning("close_commitment returned a non-UUID id: %r", raw)
                continue
            if parsed not in ids:
                ids.append(parsed)
        if len(ids) > settings.chat_max_close_targets:
            logger.warning("close_commitment named %d targets; capping", len(ids))
        return ids[: settings.chat_max_close_targets]

    def _apply_close(
        self, user_id: UUID, commitment_id: UUID, action: CloseAction, user_tz: ZoneInfo
    ) -> tuple[bool, CommitmentResponse | None]:
        """
        Apply one close action.

        Args:
            user_id: Owner of the commitment.
            commitment_id: The open commitment to close.
            action: done / abandoned (status change) or deleted (hard delete).
            user_tz: The user's timezone, for the day it was done on.

        Returns:
            (changed, after): whether the commitment changed, and it as it
            is now (None once deleted).
        """
        if action == "deleted":
            return self._service.delete(user_id, commitment_id), None
        status = CommitmentStatus.DONE if action == "done" else CommitmentStatus.ABANDONED
        updated = self._service.update(
            user_id, commitment_id, CommitmentUpdate(status=status), user_tz
        )
        return updated is not None, updated

    # ------------------------------------------------------------------
    # Follow-ups (ADR-0049)
    # ------------------------------------------------------------------

    @staticmethod
    def _with_next_days(
        reply: str,
        touched: list[CommitmentResponse],
        follow_ups: list[CommitmentResponse],
        user_tz: ZoneInfo,
    ) -> str:
        """
        The reply, ending with when each every-N-days task is next and the
        first thing to ask. The server works the day out, so it says it.

        Args:
            reply: The LLM's reply.
            touched: What this turn added or finished, as it is now.
            follow_ups: Those with a question to ask.
            user_tz: The user's timezone.

        Returns:
            The reply to show, store and read aloud.
        """
        parts = [reply.strip()]
        for c in touched:
            day = commitment_day(c.due_at, c.due_on, user_tz)
            if c.status != CommitmentStatus.OPEN or not c.repeat_every_days or day is None:
                continue
            if (
                follow_ups
                and follow_ups[0].id == c.id
                and c.follow_up_questions[0].kind == "sunday"
            ):
                continue  # the question below names the day
            which = "Next" if c.times_done else "First"
            name = f"{which} one" if len(touched) == 1 else f"{which} “{c.text}”"
            parts.append(f"{name}: {day_label(day)}.")
        if follow_ups:
            parts.append(follow_ups[0].follow_up_questions[0].text)
        return " ".join(p for p in parts if p)

    @staticmethod
    def _close_fallback_reply() -> str:
        """Honest reply when a close/delete couldn't be applied."""
        return "I couldn't find that on your open list — which one did you mean?"

    @staticmethod
    def _roll_past_year(resolved: datetime, now: datetime, user_tz: ZoneInfo) -> datetime:
        """
        An absolute date the LLM put in a year already gone by ("Jan 15"
        said in December, written as this January), moved to its next
        occurrence at the same local time. A date only days back is left
        for the clamp-to-now rule in _parse_due_at.
        """
        local = resolved.astimezone(user_tz)
        upcoming = roll_to_upcoming(local.date(), now.astimezone(user_tz).date())
        if upcoming == local.date():
            return resolved
        rolled = datetime.combine(upcoming, local.time().replace(tzinfo=None), tzinfo=user_tz)
        logger.warning("chat: due_at %s was a past year; moved to %s", local, rolled)
        return rolled.astimezone(UTC)

    @staticmethod
    def _parse_recurrence(value: str | None) -> Recurrence:
        """Map the LLM's recurrence string to the enum; default to NONE."""
        try:
            return Recurrence(value) if value else Recurrence.NONE
        except ValueError:
            return Recurrence.NONE

    def _unasked_day(
        self,
        due_str: str | None,
        message: str,
        user_tz: ZoneInfo,
        current: datetime | None = None,
    ) -> date | None:
        """
        The day of an LLM due_at whose time is only its 9am default.

        Args:
            due_str: The due_at the LLM returned.
            message: What the user said.
            user_tz: The user's timezone.
            current: The time the item being moved has now, if any. A 9am on
                that same day changes its time, so it is not the default.

        Returns:
            The local day, moved up to today if it has passed; None when
            there is no due_at or the user did give its time.
        """
        resolved = self._resolve_due_at(due_str, user_tz)
        if resolved is None or not is_unasked_time(resolved, message, user_tz):
            return None
        day = to_user_date(resolved, user_tz)
        if current is not None and day == to_user_date(current, user_tz):
            return None
        return max(day, self._clock().astimezone(user_tz).date())

    @staticmethod
    def _resolve_due_at(due_str: str | None, user_tz: ZoneInfo) -> datetime | None:
        """
        Convert an LLM-emitted due_at string to a tz-aware UTC datetime,
        which may be in the past.

        The LLM emits a naive wall-clock time (no offset), meaning the time in
        the USER'S timezone. We attach the user's timezone, then convert to UTC
        so reminders fire at the right absolute instant and every device renders
        it in its own local time. Invalid values are dropped (returns None).
        """
        if not due_str:
            return None
        try:
            parsed = datetime.fromisoformat(due_str)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=user_tz)
            resolved = parsed.astimezone(UTC)
        except (ValueError, TypeError):
            logger.warning(f"chat: invalid due_at dropped: {due_str!r}")
            return None
        return ChatService._roll_past_year(resolved, datetime.now(UTC), user_tz)

    @staticmethod
    def _parse_due_at(due_str: str | None, user_tz: ZoneInfo) -> datetime | None:
        """
        An LLM-emitted due_at as a UTC datetime that is never in the past.

        A same-day relative phrase ("tonight", "in an hour") can resolve to an
        instant that's already passed by the time it gets here — e.g. no
        explicit rule for what "tonight" defaults to, or a plain LLM mistake.
        Since this product's whole model is a reminder firing at a real future
        moment, a past due_at is never useful and just leaves a commitment
        permanently "overdue" from the instant it's created. Clamp forward to
        "now" rather than silently accept it.
        """
        resolved = ChatService._resolve_due_at(due_str, user_tz)
        if resolved is None:
            return None
        now = datetime.now(UTC)
        if resolved < now:
            logger.warning(
                f"chat: due_at {due_str!r} resolved to the past ({resolved.isoformat()}); "
                "clamping to now"
            )
            return now
        return resolved
