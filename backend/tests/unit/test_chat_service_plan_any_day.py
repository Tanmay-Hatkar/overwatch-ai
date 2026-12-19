"""
test_chat_service_plan_any_day.py — Planning a day other than today, and
adding items on future dates, through chat (ADR-0040, ADR-0041).

The regression at the top replays the production chat of 2026-12-19 22:35
America/Toronto, where "plan my tomorrow" got three replies asking to
confirm tomorrow and no plan. The LLM is mocked at both import sites; the
chat clock is pinned to 22:35 Toronto on the real current date, so the
planned day (tomorrow) is always ahead of the real clock that lock-in uses.
"""

import json
from datetime import UTC, date, datetime, time, timedelta
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.config import settings
from app.database import Connection
from app.models.chat import ChatRequest
from app.models.commitment import CommitmentKind
from app.models.day_plan import PlanBlock
from app.repositories.conversation_repository import ConversationRepository
from app.services.chat_service import PLAN_DAY_OUT_OF_RANGE_REPLY, ChatService
from app.services.commitment_service import CommitmentService
from app.services.day_plan_service import DayPlanService
from tests import pg

CHAT_LLM = "app.services.chat_service.call_llm"
PLAN_LLM = "app.services.day_plan_service.call_llm"
UID = uuid4()
TORONTO = ZoneInfo("America/Toronto")
TODAY = datetime.now(TORONTO).date()
TOMORROW = TODAY + timedelta(days=1)

# The production chat, word for word.
BRAIN_DUMP = (
    "I want to plan my tomorrow day. I have a part time shift at 6am to 1:40. I ll get "
    "back home by 2:30. I would prolly take a nap but Ibwant to hit the gym tomorrow and "
    "finish two videos of syatemdesign / Don't have a timeline for that"
)
OLD_REPLY_1 = (
    "It seems you want to plan for tomorrow instead of today. Would you like to focus on "
    "planning that for tomorrow?"
)
CONFIRM = "Yes for tomorrow"
OLD_REPLY_2 = (
    "It looks like you want to plan for tomorrow instead of today. Let me know if you want "
    "to adjust anything for today or if you want to focus on tomorrow's plan."
)
FOCUS_ON_TOMORROW = "I want to focus on tomorrow's plan"

PLANNED_REPLY = (
    "Here's tomorrow. Shift until 1:40, home by 2:30, a nap, the gym at 4, and both "
    "system design videos in the evening. Lock it in, or tell me what to change."
)


def _clock_at(hour: int, minute: int = 0, day: date = TODAY):
    """A ChatService clock pinned to a local time in Toronto."""
    moment = datetime.combine(day, time(hour, minute), tzinfo=TORONTO)
    return lambda: moment.astimezone(UTC)


def _intent(intent: str, **fields: object) -> str:
    return json.dumps({"intent": intent, "reply": "placeholder", **fields})


def _block(text: str, start: str, minutes: int, kind: str = "task", **extra: object) -> dict:
    return {"text": text, "start": start, "duration_minutes": minutes, "kind": kind, **extra}


TOMORROW_PLAN = json.dumps(
    {
        "blocks": [
            _block("Work shift", "06:00", 460, "fixed", item_kind="event"),
            _block("Commute home", "13:40", 50, "fixed", item_kind="event"),
            _block("Nap", "14:30", 45, item_kind="routine"),
            _block("Gym", "16:00", 60, item_kind="routine"),
            _block("Dinner", "18:00", 45, "break"),
            _block("System design video 1", "19:00", 45, item_kind="focus", focus=True),
            _block("System design video 2", "20:00", 45, item_kind="focus", focus=True),
        ],
        "reply": PLANNED_REPLY,
    }
)


@pytest.fixture(autouse=True)
def _uid_user(db_connection: Connection) -> None:
    pg.insert_user(db_connection, UID)


@pytest.fixture
def conversation(db_connection: Connection) -> ConversationRepository:
    return ConversationRepository(db_connection)


def _chat(service: CommitmentService, conversation: ConversationRepository, clock) -> ChatService:
    return ChatService(service, None, conversation, None, DayPlanService(service), clock=clock)


def _send(chat: ChatService, message: str, **fields: object):
    return chat.handle(UID, ChatRequest(message=message, timezone=TORONTO.key, **fields))


def _local(block: PlanBlock) -> datetime:
    return block.start.astimezone(TORONTO)


# ---------------------------------------------------------------------------
# Regression: the production conversation
# ---------------------------------------------------------------------------


def test_production_conversation_now_ends_in_a_plan_for_tomorrow(
    service: CommitmentService, conversation: ConversationRepository
) -> None:
    """
    The exact state production was in: two "you want tomorrow?" replies.
    The third message ("I want to focus on tomorrow's plan") plans tomorrow
    from the brain-dump in the conversation, even when the intent call
    names no date, and the reply says which day.
    """
    for role, text in [
        ("user", BRAIN_DUMP),
        ("assistant", OLD_REPLY_1),
        ("user", CONFIRM),
        ("assistant", OLD_REPLY_2),
    ]:
        conversation.append(UID, role, text)
    chat = _chat(service, conversation, _clock_at(22, 35))

    with (
        patch(CHAT_LLM, return_value=_intent("plan_day", plan_date=None)),
        patch(PLAN_LLM, return_value=TOMORROW_PLAN) as plan_llm,
    ):
        response = _send(chat, FOCUS_ON_TOMORROW)

    prompt = plan_llm.call_args.kwargs["user_prompt"]
    assert f"Planning for: tomorrow — {TOMORROW:%A}, {TOMORROW.isoformat()}" in prompt
    assert "Earliest start: 07:00" in prompt
    assert f"User: {BRAIN_DUMP}" in prompt  # the brain-dump reaches the planner
    assert response.intent == "plan_day"
    assert response.reply == PLANNED_REPLY
    blocks = response.plan or []
    assert {_local(b).date() for b in blocks} == {TOMORROW}
    assert [(b.text, b.kind) for b in blocks][:3] == [
        ("Work shift", "fixed"),
        ("Commute home", "fixed"),
        ("Nap", "task"),
    ]
    assert _local(blocks[0]).time() == time(6, 0)  # the shift keeps its time, before wake-up
    assert service.list(UID) == []


def test_production_conversation_replayed_from_the_start(
    service: CommitmentService, conversation: ConversationRepository
) -> None:
    """
    All three messages in order. The brain-dump alone gets tomorrow's plan;
    each confirmation re-plans tomorrow instead of asking again; locking in
    saves the tasks on tomorrow with their kinds.
    """
    chat = _chat(service, conversation, _clock_at(22, 35))
    replies = []
    plan = None
    with patch(PLAN_LLM, return_value=TOMORROW_PLAN):
        for message, plan_date in [
            (BRAIN_DUMP, TOMORROW.isoformat()),
            (CONFIRM, TOMORROW.isoformat()),
            (FOCUS_ON_TOMORROW, None),
        ]:
            with patch(CHAT_LLM, return_value=_intent("plan_day", plan_date=plan_date)):
                response = _send(chat, message, pending_plan=plan)
            assert response.intent == "plan_day"
            assert response.plan, f"no plan for {message!r}"
            plan = response.plan
            replies.append(response.reply)
        with patch(CHAT_LLM, return_value=_intent("confirm_plan")):
            locked = _send(chat, "lock it in", pending_plan=plan)

    assert all("tomorrow" in reply.lower() for reply in replies)
    assert locked.locked_in is not None
    saved = sorted(locked.locked_in.created, key=lambda c: c.due_at or datetime.max)
    assert [(c.text, c.kind) for c in saved] == [
        ("Work shift", CommitmentKind.EVENT),
        ("Commute home", CommitmentKind.EVENT),
        ("Nap", CommitmentKind.ROUTINE),
        ("Gym", CommitmentKind.ROUTINE),
        ("System design video 1", CommitmentKind.FOCUS),
        ("System design video 2", CommitmentKind.FOCUS),
    ]
    assert {c.due_at.astimezone(TORONTO).date() for c in saved if c.due_at} == {TOMORROW}
    shift = saved[0]
    assert shift.due_at is not None
    assert shift.due_at.astimezone(TORONTO).time() == time(6, 0)
    assert shift.duration_minutes == 460  # 6 AM to 1:40 PM
    assert locked.reply == (
        "Locked in. 6 blocks on your schedule, starting with Work shift tomorrow at 6 AM."
    )
    assert len(service.list(UID)) == 6  # the dinner break is never saved


def test_intent_call_giving_today_for_my_tomorrow_day_still_plans_tomorrow(
    service, conversation
) -> None:
    """The LLM copies today's row into plan_date; the message's 'tomorrow' wins."""
    line = _planned_day(
        service, conversation, _clock_at(22, 35), BRAIN_DUMP, plan_date=TODAY.isoformat()
    )
    assert line == f"Planning for: tomorrow — {TOMORROW:%A}, {TOMORROW.isoformat()}"


# ---------------------------------------------------------------------------
# Which day gets planned
# ---------------------------------------------------------------------------


def _planned_day(service, conversation, clock, message: str, **intent_fields: object) -> str:
    """Send one plan_day turn; return the planner prompt's 'Planning for' line."""
    chat = _chat(service, conversation, clock)
    with (
        patch(CHAT_LLM, return_value=_intent("plan_day", **intent_fields)),
        patch(PLAN_LLM, return_value=json.dumps({"blocks": [], "reply": "What's on?"})) as llm,
    ):
        _send(chat, message)
    prompt = llm.call_args.kwargs["user_prompt"]
    return next(line for line in prompt.splitlines() if line.startswith("Planning for:"))


def test_plan_my_day_in_the_evening_plans_tomorrow(service, conversation) -> None:
    line = _planned_day(
        service, conversation, _clock_at(settings.day_plan_evening_hour, 30), "plan my day"
    )
    assert line == f"Planning for: tomorrow — {TOMORROW:%A}, {TOMORROW.isoformat()}"


def test_plan_my_day_in_the_morning_plans_today(service, conversation) -> None:
    line = _planned_day(service, conversation, _clock_at(9), "plan my day")
    assert line == f"Planning for: today — {TODAY:%A}, {TODAY.isoformat()}"


def test_tomorrow_in_the_message_wins_when_the_intent_call_gives_no_date(
    service, conversation
) -> None:
    line = _planned_day(service, conversation, _clock_at(10), "plan tmrw for me", plan_date=None)
    assert line.startswith("Planning for: tomorrow")


def test_a_named_day_ahead_is_planned_on_that_day(
    service: CommitmentService, conversation: ConversationRepository
) -> None:
    """'Plan Dec 24' style: blocks land on that day and the reply names it."""
    target = TODAY + timedelta(days=5)
    chat = _chat(service, conversation, _clock_at(11))
    output = json.dumps(
        {
            "blocks": [_block("Wrap gifts", "10:00", 60, item_kind="todo")],
            "reply": "One block in the morning. Lock it in?",
        }
    )
    with (
        patch(CHAT_LLM, return_value=_intent("plan_day", plan_date=target.isoformat())),
        patch(PLAN_LLM, return_value=output) as plan_llm,
    ):
        response = _send(chat, f"plan {target:%B} {target.day}")

    assert f"Planning for: {target:%A} — {target:%A}" in plan_llm.call_args.kwargs["user_prompt"]
    [block] = response.plan or []
    assert _local(block) == datetime.combine(target, time(10), tzinfo=TORONTO)
    assert block.item_kind == CommitmentKind.TODO
    assert response.reply == f"This is for {target:%A}. One block in the morning. Lock it in?"


def test_adjusting_a_plan_for_a_later_day_keeps_that_day(service, conversation) -> None:
    """'Move gym to 6' names no day: the plan being adjusted decides it."""
    target = TODAY + timedelta(days=3)
    pending = [
        PlanBlock(
            text="Gym",
            start=datetime.combine(target, time(9), tzinfo=TORONTO),
            duration_minutes=60,
        )
    ]
    chat = _chat(service, conversation, _clock_at(10))
    with (
        patch(CHAT_LLM, return_value=_intent("plan_day")),
        patch(PLAN_LLM, return_value=json.dumps({"blocks": [], "reply": "ok"})) as llm,
    ):
        _send(chat, "move gym to 6", pending_plan=pending)
    assert f"Planning for: {target:%A}" in llm.call_args.kwargs["user_prompt"]


def test_a_day_that_cannot_be_planned_is_said_once_plainly(service, conversation) -> None:
    chat = _chat(service, conversation, _clock_at(10))
    yesterday = (TODAY - timedelta(days=1)).isoformat()
    with (
        patch(CHAT_LLM, return_value=_intent("plan_day", plan_date=yesterday)),
        patch(PLAN_LLM) as plan_llm,
    ):
        response = _send(chat, "plan yesterday")
    assert (response.intent, response.reply) == ("general", PLAN_DAY_OUT_OF_RANGE_REPLY)
    plan_llm.assert_not_called()


# ---------------------------------------------------------------------------
# add_commitment on future dates, with kinds
# ---------------------------------------------------------------------------


def _add(service, conversation, clock, message: str, **fields: object):
    """One add_commitment turn; returns (response, the intent call's user prompt)."""
    chat = _chat(service, conversation, clock)
    with patch(CHAT_LLM, return_value=_intent("add_commitment", **fields)) as llm:
        response = _send(chat, message)
    return response, llm.call_args.kwargs["user_prompt"]


def test_date_table_marks_tomorrow_in_the_users_timezone_late_at_night(
    service, conversation
) -> None:
    """At 22:35 in Toronto it is already the next day in UTC; tomorrow is still local."""
    _, prompt = _add(
        service, conversation, _clock_at(22, 35), "remind me tomorrow", text="x", due_at=None
    )
    assert f"{TODAY.isoformat()} — {TODAY:%A} (today)" in prompt
    assert f"{TOMORROW.isoformat()} — {TOMORROW:%A} (tomorrow)" in prompt


def test_meeting_next_tuesday_is_saved_as_a_meeting_in_local_time(service, conversation) -> None:
    tuesday = TODAY + timedelta(days=(1 - TODAY.weekday()) % 7 or 7)
    response, _ = _add(
        service,
        conversation,
        _clock_at(22, 35),
        "add a meeting with Sam next Tuesday at 3",
        text="Meeting with Sam",
        due_at=f"{tuesday.isoformat()}T15:00:00",
        kind="meeting",
    )
    saved = response.commitment
    assert saved is not None
    assert saved.due_at == datetime.combine(tuesday, time(15), tzinfo=TORONTO)
    assert (saved.kind, saved.duration_minutes, saved.focus) == (
        CommitmentKind.MEETING,
        settings.kind_meeting_default_minutes,
        False,
    )


def test_reminder_on_saturday_is_a_reminder_at_that_moment(service, conversation) -> None:
    saturday = TODAY + timedelta(days=(5 - TODAY.weekday()) % 7 or 7)
    response, _ = _add(
        service,
        conversation,
        _clock_at(9),
        "remind me to call mom on Saturday at 11am",
        text="Call mom",
        due_at=f"{saturday.isoformat()}T11:00:00",
        kind="reminder",
    )
    saved = response.commitment
    assert saved is not None
    assert saved.due_at == datetime.combine(saturday, time(11), tzinfo=TORONTO)
    assert (saved.kind, saved.duration_minutes) == (CommitmentKind.REMINDER, None)


def test_absolute_date_written_in_a_past_year_moves_to_next_year(service, conversation) -> None:
    """'Jan 15' said in December, written by the LLM as this January."""
    past = date(TODAY.year, 1, 15)
    if (TODAY - past).days <= 7:
        pytest.skip("only meaningful once Jan 15 is more than a week gone")
    response, _ = _add(
        service,
        conversation,
        _clock_at(10),
        "dentist Jan 15 at 9",
        text="Dentist",
        due_at=f"{past.isoformat()}T09:00:00",
        kind="event",
    )
    saved = response.commitment
    assert saved is not None and saved.due_at is not None
    assert saved.due_at.astimezone(TORONTO) == datetime(TODAY.year + 1, 1, 15, 9, tzinfo=TORONTO)
    assert saved.duration_minutes == settings.kind_event_default_minutes


@pytest.mark.parametrize(
    ("message", "kind", "focus"),
    [
        ("meeting with Sam at 3", "meeting", False),
        ("1:1 with my manager Thursday 10am", "meeting", False),
        ("dentist Friday at 4", "event", False),
        ("dinner with Priya Saturday 7pm", "event", False),
        ("remind me to call mom at 11", "reminder", False),
        ("wake me at 6:30", "reminder", False),
        ("deep work 2 hours at 9", "focus", True),
        ("focus block on the essay at 10", "focus", True),
        ("gym at 7 tomorrow", "routine", False),
        ("I need to finish the report", "todo", False),
    ],
)
def test_kind_from_the_intent_call_is_saved(
    service, conversation, message: str, kind: str, focus: bool
) -> None:
    """Each phrasing's kind, as the intent call classifies it, is kept with its defaults."""
    due = None if kind == "todo" else f"{TOMORROW.isoformat()}T10:00:00"
    response, _ = _add(
        service, conversation, _clock_at(9), message, text=message, due_at=due, kind=kind
    )
    assert response.commitment is not None
    assert response.commitment.kind == CommitmentKind(kind)
    assert response.commitment.focus is focus


def test_an_unknown_kind_is_inferred(service, conversation) -> None:
    response, _ = _add(
        service, conversation, _clock_at(9), "x", text="Renew passport", kind="errand"
    )
    assert response.commitment is not None
    assert response.commitment.kind == CommitmentKind.TODO


def test_modify_can_change_the_kind(service, conversation) -> None:
    created, _ = _add(
        service,
        conversation,
        _clock_at(9),
        "x",
        text="Sync with Sam",
        due_at=f"{TOMORROW.isoformat()}T15:00:00",
    )
    assert created.commitment is not None
    chat = _chat(service, conversation, _clock_at(9))
    with patch(
        CHAT_LLM,
        return_value=_intent(
            "modify_commitment",
            target_commitment_id=str(created.commitment.id),
            kind="meeting",
        ),
    ):
        response = _send(chat, "make that a meeting")
    assert response.commitment is not None
    assert response.commitment.kind == CommitmentKind.MEETING
