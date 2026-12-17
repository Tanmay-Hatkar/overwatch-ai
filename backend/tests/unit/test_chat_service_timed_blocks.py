"""
test_chat_service_timed_blocks.py — ChatService handling of the timed-block
fields duration_minutes + focus (ADR-0027).

The LLM is mocked at the import site in chat_service, same as
test_chat_service.py. The point under test: a stated length becomes a
structured duration_minutes (never folded into text), focus is opt-in, and
modify_commitment can change either without touching anything else.
"""

import json
from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4

import pytest

from app.database import Connection
from app.models.chat import ChatRequest
from app.models.commitment import CommitmentCreate
from app.providers.mock_calendar_provider import MockCalendarProvider
from app.services.calendar_service import CalendarService
from app.services.chat_service import ChatService
from app.services.commitment_service import CommitmentService
from tests import pg

LLM_PATCH = "app.services.chat_service.call_llm"

UID = uuid4()


@pytest.fixture(autouse=True)
def _uid_user(db_connection: Connection) -> None:
    """UID owns this module's rows; the schema requires that user to exist."""
    pg.insert_user(db_connection, UID)


@pytest.fixture
def chat_service(service: CommitmentService) -> ChatService:
    """ChatService wired to the in-memory CommitmentService + mock calendar."""
    return ChatService(service, CalendarService(MockCalendarProvider()))


def _llm(intent: str, **fields: object) -> str:
    """Build the JSON the LLM is expected to return."""
    payload: dict[str, object] = {"intent": intent, "text": None, "due_at": None, "reply": "ok"}
    payload.update(fields)
    return json.dumps(payload)


def _future_at(hour: int, days: int = 2) -> str:
    """A naive local ISO datetime safely in the future (avoids the past clamp)."""
    day = (datetime.now(UTC) + timedelta(days=days)).date().isoformat()
    return f"{day}T{hour:02d}:00:00"


def _future_utc(days: int = 2) -> datetime:
    """An aware UTC datetime safely in the future, for seeding commitments."""
    return datetime.now(UTC) + timedelta(days=days)


# ---------------------------------------------------------------------------
# add_commitment
# ---------------------------------------------------------------------------


def test_single_add_captures_duration_and_focus(chat_service: ChatService) -> None:
    """'prep at 2:30 for 90 minutes, no distractions' becomes a guarded 90-min block."""
    fake = _llm(
        "add_commitment",
        text="Interview prep",
        due_at=_future_at(14),
        duration_minutes=90,
        focus=True,
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(
            UID, ChatRequest(message="prep at 2:30 for 90 min, no distractions")
        )

    assert result.commitment is not None
    assert result.commitment.text == "Interview prep"
    assert result.commitment.duration_minutes == 90
    assert result.commitment.focus is True


def test_single_add_without_block_fields_is_unguarded_with_no_length(
    chat_service: ChatService,
) -> None:
    """Output that omits the new keys still creates a plain commitment."""
    fake = _llm("add_commitment", text="Call mom", due_at=_future_at(15))
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="call mom at 3"))

    assert result.commitment is not None
    assert result.commitment.duration_minutes is None
    assert result.commitment.focus is False


def test_duration_without_due_at_is_dropped(chat_service: ChatService) -> None:
    """A length with no start isn't a block."""
    fake = _llm("add_commitment", text="Read", duration_minutes=30)
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="read for 30 minutes"))

    assert result.commitment is not None
    assert result.commitment.duration_minutes is None


def test_malformed_duration_does_not_fail_the_turn(chat_service: ChatService) -> None:
    """A garbage length is dropped; the commitment is still created."""
    fake = _llm("add_commitment", text="Prep", due_at=_future_at(14), duration_minutes="a while")
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="prep at 2 for a while"))

    assert result.commitment is not None
    assert result.commitment.duration_minutes is None


def test_infinite_duration_does_not_fail_the_turn(chat_service: ChatService) -> None:
    """A JSON 1e999 (parsed as inf) is dropped instead of crashing the turn."""
    fake = _llm("add_commitment", text="Prep", due_at=_future_at(14)).replace(
        '"reply"', '"duration_minutes": 1e999, "reply"'
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="prep at 2 forever"))

    assert result.commitment is not None
    assert result.commitment.text == "Prep"
    assert result.commitment.duration_minutes is None


def test_multi_add_gives_each_item_its_own_block_fields(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """Each item in a multi-add carries its own duration and focus."""
    fake = _llm(
        "add_commitment",
        items=[
            {"text": "Write", "due_at": _future_at(9), "duration_minutes": 120, "focus": True},
            {"text": "Gym", "due_at": _future_at(18), "duration_minutes": 60},
            {"text": "Email landlord", "due_at": None},
        ],
    )
    with patch(LLM_PATCH, return_value=fake):
        chat_service.handle(
            UID, ChatRequest(message="write 9-11 focused, gym at 6 for an hour, email landlord")
        )

    by_text = {c.text: c for c in service.list(UID)}
    assert (by_text["Write"].duration_minutes, by_text["Write"].focus) == (120, True)
    assert (by_text["Gym"].duration_minutes, by_text["Gym"].focus) == (60, False)
    assert (by_text["Email landlord"].duration_minutes, by_text["Email landlord"].focus) == (
        None,
        False,
    )


# ---------------------------------------------------------------------------
# modify_commitment
# ---------------------------------------------------------------------------


def test_modify_changes_duration_only(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """'make the prep block 2 hours' changes the length and nothing else."""
    due = _future_utc()
    c = service.create(
        UID, CommitmentCreate(text="Interview prep", due_at=due, duration_minutes=90, focus=True)
    )
    fake = _llm("modify_commitment", target_commitment_id=str(c.id), duration_minutes=120)
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="make the prep block 2 hours"))

    assert result.commitment is not None
    assert result.commitment.duration_minutes == 120
    assert result.commitment.focus is True
    assert result.commitment.text == "Interview prep"
    assert result.commitment.due_at == due


def test_modify_can_guard_a_block(chat_service: ChatService, service: CommitmentService) -> None:
    """'guard my writing block' turns focus on without touching the length."""
    c = service.create(
        UID, CommitmentCreate(text="Write", due_at=_future_utc(), duration_minutes=60)
    )
    fake = _llm("modify_commitment", target_commitment_id=str(c.id), focus=True)
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="guard my writing block"))

    assert result.commitment is not None
    assert result.commitment.focus is True
    assert result.commitment.duration_minutes == 60


def test_modify_without_block_fields_leaves_them_alone(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """A retitle must not clear the length or the guard."""
    c = service.create(
        UID, CommitmentCreate(text="Write", due_at=_future_utc(), duration_minutes=60, focus=True)
    )
    fake = _llm("modify_commitment", target_commitment_id=str(c.id), text="Write chapter 2")
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="rename it to write chapter 2"))

    assert result.commitment is not None
    assert result.commitment.duration_minutes == 60
    assert result.commitment.focus is True


def test_modify_reschedule_keeps_the_block_guarded(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """'push interview prep to 3pm' moves the start; length and guard stay."""
    c = service.create(
        UID,
        CommitmentCreate(
            text="Interview prep", due_at=_future_utc(), duration_minutes=90, focus=True
        ),
    )
    fake = _llm(
        "modify_commitment",
        target_commitment_id=str(c.id),
        due_at=_future_at(15),
        duration_minutes=None,
        focus=None,
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="push interview prep to 3pm"))

    assert result.commitment is not None
    assert result.commitment.due_at != c.due_at
    assert result.commitment.duration_minutes == 90
    assert result.commitment.focus is True


def test_modify_duration_on_untimed_commitment_is_ignored(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """A length can't be added to a commitment with no start."""
    c = service.create(UID, CommitmentCreate(text="Read"))
    fake = _llm("modify_commitment", target_commitment_id=str(c.id), duration_minutes=30)
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="make reading 30 minutes"))

    assert result.commitment is not None
    assert result.commitment.duration_minutes is None


def test_modify_can_add_a_duration_alongside_a_new_start(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """Scheduling an untimed item and giving it a length in one edit works."""
    c = service.create(UID, CommitmentCreate(text="Read"))
    fake = _llm(
        "modify_commitment",
        target_commitment_id=str(c.id),
        due_at=_future_at(20),
        duration_minutes=30,
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="read at 8pm for 30 min"))

    assert result.commitment is not None
    assert result.commitment.due_at is not None
    assert result.commitment.duration_minutes == 30


# ---------------------------------------------------------------------------
# prompt context
# ---------------------------------------------------------------------------


def test_editable_context_shows_block_length_and_guard(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """The LLM sees each block's length and guard, so edits can reference them."""
    service.create(
        UID,
        CommitmentCreate(
            text="Interview prep", due_at=_future_utc(), duration_minutes=90, focus=True
        ),
    )
    with patch(LLM_PATCH, return_value=_llm("general")) as llm:
        chat_service.handle(UID, ChatRequest(message="hey"))

    user_prompt = llm.call_args.kwargs["user_prompt"]
    assert '"Interview prep" due' in user_prompt
    assert ", 90 min, focus" in user_prompt
