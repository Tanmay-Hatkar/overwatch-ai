"""
test_chat_service_day_plan.py — The day planner through chat (ADR-0039):
the plan_day / confirm_plan intents and ChatService.lock_plan.

call_llm is mocked at both import sites: chat_service (the intent call) and
day_plan_service (the planning call). handle() reads the real clock, so each
test chats from a timezone where it's currently daytime, which leaves room
for blocks later today whenever the suite runs.
"""

import json
from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.database import Connection
from app.models.chat import ChatRequest
from app.models.day_plan import PlanBlock, PlanLockRequest
from app.repositories.conversation_repository import ConversationRepository
from app.services.chat_service import (
    LOCK_IN_MESSAGE,
    NO_PENDING_PLAN_REPLY,
    NO_PLANNER_REPLY,
    ChatError,
    ChatService,
)
from app.services.commitment_service import CommitmentService
from app.services.day_plan_service import DayPlanService
from tests import pg

CHAT_LLM = "app.services.chat_service.call_llm"
PLAN_LLM = "app.services.day_plan_service.call_llm"
UID = uuid4()


def _daytime_tz() -> ZoneInfo:
    """A fixed-offset zone where the local hour right now is between 6 and 15."""
    for offset in range(-12, 15):
        # Etc/GMT signs are inverted: Etc/GMT-5 is UTC+5.
        name = f"Etc/GMT{'-' if offset > 0 else '+'}{abs(offset)}" if offset else "Etc/GMT"
        tz = ZoneInfo(name)
        if 6 <= datetime.now(tz).hour <= 15:
            return tz
    raise AssertionError("no daytime zone found")


TZ = _daytime_tz()


def _later_today(hours: int) -> str:
    """'HH:MM' a few hours from now in TZ (still today: now is before 4pm there)."""
    return (datetime.now(TZ) + timedelta(hours=hours)).strftime("%H:%M")


def _intent(intent: str) -> str:
    return json.dumps({"intent": intent, "reply": "placeholder"})


def _plan(*blocks: dict, reply: str = "Two blocks today. Lock it in?") -> str:
    return json.dumps({"blocks": list(blocks), "reply": reply})


def _task(text: str, hours: int, minutes: int = 30) -> dict:
    return {"text": text, "start": _later_today(hours), "duration_minutes": minutes, "kind": "task"}


def _pending(*texts: str) -> list[PlanBlock]:
    """A proposal the client might send back: tasks a day ahead."""
    start = datetime.now(UTC) + timedelta(days=1)
    return [
        PlanBlock(text=t, start=start + timedelta(hours=i), duration_minutes=30)
        for i, t in enumerate(texts)
    ]


@pytest.fixture(autouse=True)
def _uid_user(db_connection: Connection) -> None:
    pg.insert_user(db_connection, UID)


@pytest.fixture
def conversation(db_connection: Connection) -> ConversationRepository:
    return ConversationRepository(db_connection)


@pytest.fixture
def chat(service: CommitmentService, conversation: ConversationRepository) -> ChatService:
    """ChatService with a planner and DB-backed conversation, no calendar."""
    return ChatService(service, None, conversation, None, DayPlanService(service))


def _send(chat: ChatService, message: str, **fields: object):
    return chat.handle(UID, ChatRequest(message=message, timezone=TZ.key, **fields))


def test_plan_day_proposes_without_saving(
    chat: ChatService, service: CommitmentService, conversation: ConversationRepository
) -> None:
    """The plan comes back with the planner's reply; nothing is written yet."""
    with (
        patch(CHAT_LLM, return_value=_intent("plan_day")),
        patch(PLAN_LLM, return_value=_plan(_task("Write", 1), _task("Gym", 3, 60))) as plan_llm,
    ):
        response = _send(chat, "plan my day: write and gym")

    assert response.intent == "plan_day"
    assert response.reply == "Two blocks today. Lock it in?"
    assert [b.text for b in response.plan or []] == ["Write", "Gym"]
    assert response.commitment is None and response.locked_in is None
    assert service.list(UID) == []
    assert (
        'User just said: "plan my day: write and gym"' in plan_llm.call_args.kwargs["user_prompt"]
    )
    assert [t.content for t in conversation.recent(UID)] == [
        "plan my day: write and gym",
        "Two blocks today. Lock it in?",
    ]


def test_pending_plan_reaches_both_prompts(chat: ChatService) -> None:
    """The intent call sees the plan awaiting confirmation; the planner re-plans from it."""
    with (
        patch(CHAT_LLM, return_value=_intent("plan_day")) as intent_llm,
        patch(PLAN_LLM, return_value=_plan(_task("Gym", 4, 60))) as plan_llm,
    ):
        _send(chat, "move gym to the evening", pending_plan=_pending("Gym"))

    intent_prompt = intent_llm.call_args.kwargs["user_prompt"]
    assert "Proposed plan awaiting confirmation" in intent_prompt
    assert "Gym" in intent_prompt.split("Proposed plan awaiting confirmation")[1]
    current = plan_llm.call_args.kwargs["user_prompt"].split("Current proposed plan")[1]
    assert "Gym" in current.split("Recent conversation")[0]


def test_no_pending_plan_is_shown_as_none(chat: ChatService) -> None:
    with patch(CHAT_LLM, return_value=_intent("general")) as intent_llm:
        _send(chat, "hey")
    section = intent_llm.call_args.kwargs["user_prompt"].split("awaiting confirmation")[1]
    assert section.split("\n")[1].strip() == "(none)"


def test_planner_with_nothing_to_plan_returns_no_plan(chat: ChatService) -> None:
    """No blocks proposed: just the planner's question, no plan card."""
    asking = _plan(reply="What do you want to get done today?")
    with patch(CHAT_LLM, return_value=_intent("plan_day")), patch(PLAN_LLM, return_value=asking):
        response = _send(chat, "what should I do today?")

    assert response.intent == "plan_day"
    assert response.plan is None
    assert response.reply == "What do you want to get done today?"


def test_planner_failure_is_a_chat_error(chat: ChatService) -> None:
    with (
        patch(CHAT_LLM, return_value=_intent("plan_day")),
        patch(PLAN_LLM, return_value=None),
        pytest.raises(ChatError),
    ):
        _send(chat, "plan my day")


def test_confirm_plan_locks_in_the_pending_plan(
    chat: ChatService, service: CommitmentService
) -> None:
    """'lock it in' saves the plan the client sent back."""
    with patch(CHAT_LLM, return_value=_intent("confirm_plan")):
        response = _send(chat, "looks good, lock it in", pending_plan=_pending("Write", "Gym"))

    assert response.intent == "confirm_plan"
    assert response.locked_in is not None
    assert [c.text for c in response.locked_in.created] == ["Write", "Gym"]
    assert response.reply.startswith("Locked in. 2 blocks")
    assert sorted(c.text for c in service.list(UID)) == ["Gym", "Write"]


def test_confirm_plan_without_a_pending_plan_is_honest(
    chat: ChatService, service: CommitmentService
) -> None:
    with patch(CHAT_LLM, return_value=_intent("confirm_plan")):
        response = _send(chat, "lock it in")

    assert response.intent == "general"
    assert response.reply == NO_PENDING_PLAN_REPLY
    assert response.locked_in is None
    assert service.list(UID) == []


@pytest.mark.parametrize("intent", ["plan_day", "confirm_plan"])
def test_plan_intents_without_a_planner_degrade(service: CommitmentService, intent: str) -> None:
    chat = ChatService(service)
    with patch(CHAT_LLM, return_value=_intent(intent)):
        response = chat.handle(UID, ChatRequest(message="plan my day", pending_plan=_pending("X")))
    assert (response.intent, response.reply) == ("general", NO_PLANNER_REPLY)
    assert service.list(UID) == []


def test_lock_plan_saves_and_records_the_exchange(
    chat: ChatService, service: CommitmentService, conversation: ConversationRepository
) -> None:
    """The button's lock-in reads in the history as if the user said it."""
    result = chat.lock_plan(UID, PlanLockRequest(blocks=_pending("Write"), timezone=TZ.key))

    assert [c.text for c in result.created] == ["Write"]
    assert [c.text for c in service.list(UID)] == ["Write"]
    turns = conversation.recent(UID)
    assert [(t.role, t.content) for t in turns] == [
        ("user", LOCK_IN_MESSAGE),
        ("assistant", result.reply),
    ]


def test_lock_plan_without_a_planner_raises(service: CommitmentService) -> None:
    with pytest.raises(ChatError):
        ChatService(service).lock_plan(UID, PlanLockRequest(blocks=_pending("Write")))
