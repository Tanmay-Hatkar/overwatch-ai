"""
test_chat_service_close.py — ChatService's close_commitment intent (ADR-0043).

The LLM is mocked at the chat_service import site, as in test_chat_service.py
(and at day_plan_service's, for the turns that become plan changes).
Covers done / abandoned / deleted, multi-target closes, the single-id
fallback, user scoping, the per-message cap, the honest fallback reply when
nothing could be closed, kinds (a todo finished, a meeting cancelled), and
how a close coexists with a day plan awaiting confirmation (ADR-0040).
"""

import json
from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import UUID, uuid4

import pytest

from app.config import settings
from app.database import Connection
from app.models.chat import ChatRequest, ChatResponse
from app.models.commitment import (
    CommitmentCreate,
    CommitmentKind,
    CommitmentResponse,
    CommitmentStatus,
    CommitmentUpdate,
    Recurrence,
)
from app.models.day_plan import PlanBlock
from app.services.chat_service import ChatService
from app.services.commitment_service import CommitmentService
from app.services.day_plan_service import DayPlanService
from tests import pg

LLM_PATCH = "app.services.chat_service.call_llm"
PLAN_LLM = "app.services.day_plan_service.call_llm"

UID = uuid4()


@pytest.fixture(autouse=True)
def _uid_user(db_connection: Connection) -> None:
    pg.insert_user(db_connection, UID)


@pytest.fixture
def chat(service: CommitmentService) -> ChatService:
    return ChatService(service)


@pytest.fixture
def planning_chat(service: CommitmentService) -> ChatService:
    """ChatService with a day planner, for turns made while a plan is pending."""
    return ChatService(service, None, None, None, DayPlanService(service))


def _llm(**fields: object) -> str:
    return json.dumps({"intent": "close_commitment", "reply": "llm reply", **fields})


def _say(chat: ChatService, message: str, **fields: object) -> ChatResponse:
    return chat.handle(UID, ChatRequest(message=message, timezone="UTC", **fields))


def _make(service: CommitmentService, text: str, **kwargs: object) -> CommitmentResponse:
    return service.create(UID, CommitmentCreate(text=text, **kwargs))


def _plan_reply(*texts: str) -> str:
    """A planning-call result: one task block per text, tomorrow."""
    blocks = [
        {"text": t, "start": f"{9 + i:02d}:00", "duration_minutes": 30, "kind": "task"}
        for i, t in enumerate(texts)
    ]
    return json.dumps({"blocks": blocks, "reply": "Updated the plan."})


def _pending(*blocks: tuple[str, UUID | None, str]) -> list[PlanBlock]:
    """A plan awaiting confirmation: (text, commitment_id, kind) per block, tomorrow."""
    start = datetime.now(UTC) + timedelta(days=1)
    return [
        PlanBlock(
            text=text,
            start=start + timedelta(hours=i),
            duration_minutes=30,
            kind=kind,
            commitment_id=cid,
        )
        for i, (text, cid, kind) in enumerate(blocks)
    ]


def test_close_done_marks_commitment_done(chat: ChatService, service: CommitmentService) -> None:
    c = _make(service, "Call mom")
    with patch(
        LLM_PATCH, return_value=_llm(target_commitment_ids=[str(c.id)], close_action="done")
    ):
        response = _say(chat, "just called mom")

    assert response.intent == "close_commitment"
    assert response.close_action == "done"
    assert [x.id for x in response.closed or []] == [c.id]
    assert response.reply == "llm reply"
    assert service.get(UID, c.id).status == CommitmentStatus.DONE


def test_finished_todo_is_marked_done(chat: ChatService, service: CommitmentService) -> None:
    """'I finished the report' ticks off the todo, returned with its kind."""
    due = datetime.now(UTC) + timedelta(days=2)
    c = _make(service, "Finish the report", due_at=due, kind=CommitmentKind.TODO)
    with patch(
        LLM_PATCH, return_value=_llm(target_commitment_ids=[str(c.id)], close_action="done")
    ):
        response = _say(chat, "I finished the report")

    assert response.close_action == "done"
    assert [(x.text, x.kind) for x in response.closed or []] == [
        ("Finish the report", CommitmentKind.TODO)
    ]
    assert service.get(UID, c.id).status == CommitmentStatus.DONE


def test_cancelled_meeting_is_dropped(chat: ChatService, service: CommitmentService) -> None:
    """'Cancel my meeting with Sam' drops the meeting; the response keeps its time."""
    due = datetime.now(UTC) + timedelta(days=3)
    c = _make(service, "Meeting with Sam", due_at=due, kind=CommitmentKind.MEETING)
    fake = _llm(target_commitment_ids=[str(c.id)], close_action="abandoned")
    with patch(LLM_PATCH, return_value=fake):
        response = _say(chat, "cancel my meeting with Sam")

    closed = response.closed or []
    assert response.close_action == "abandoned"
    assert [(x.kind, x.due_at) for x in closed] == [(CommitmentKind.MEETING, c.due_at)]
    assert service.get(UID, c.id).status == CommitmentStatus.ABANDONED


def test_close_abandoned_marks_commitment_abandoned(
    chat: ChatService, service: CommitmentService
) -> None:
    c = _make(service, "Dentist")
    fake = _llm(target_commitment_ids=[str(c.id)], close_action="abandoned")
    with patch(LLM_PATCH, return_value=fake):
        response = _say(chat, "never mind the dentist")

    assert response.close_action == "abandoned"
    assert service.get(UID, c.id).status == CommitmentStatus.ABANDONED


def test_close_deleted_removes_every_named_commitment(
    chat: ChatService, service: CommitmentService
) -> None:
    a = _make(service, "Do laundry")
    b = _make(service, "Hit the gym")
    keep = _make(service, "Call mom")
    fake = _llm(target_commitment_ids=[str(a.id), str(b.id)], close_action="deleted")
    with patch(LLM_PATCH, return_value=fake):
        response = _say(chat, "delete the laundry and the gym ones")

    assert response.close_action == "deleted"
    assert {x.text for x in response.closed or []} == {"Do laundry", "Hit the gym"}
    assert service.get(UID, a.id) is None
    assert service.get(UID, b.id) is None
    assert service.get(UID, keep.id) is not None


def test_close_done_on_recurring_rolls_forward(
    chat: ChatService, service: CommitmentService
) -> None:
    due = datetime.now(UTC) + timedelta(hours=1)
    c = _make(service, "Night routine", due_at=due, recurrence=Recurrence.DAILY)
    with patch(
        LLM_PATCH, return_value=_llm(target_commitment_ids=[str(c.id)], close_action="done")
    ):
        response = _say(chat, "did my night routine")

    after = service.get(UID, c.id)
    assert after.status == CommitmentStatus.OPEN
    assert after.due_at > due
    # The response keeps the time it had, so the client can put it back.
    assert [x.due_at for x in response.closed or []] == [c.due_at]


def test_close_accepts_single_target_commitment_id(
    chat: ChatService, service: CommitmentService
) -> None:
    """Models sometimes reuse modify_commitment's single-id field."""
    c = _make(service, "Call mom")
    fake = _llm(target_commitment_id=str(c.id), close_action="deleted")
    with patch(LLM_PATCH, return_value=fake):
        response = _say(chat, "delete call mom")

    assert [x.id for x in response.closed or []] == [c.id]
    assert service.get(UID, c.id) is None


def test_close_skips_bad_ids_but_applies_good_ones(
    chat: ChatService, service: CommitmentService
) -> None:
    c = _make(service, "Call mom")
    ids = ["not-a-uuid", str(uuid4()), str(c.id), str(c.id)]
    with patch(LLM_PATCH, return_value=_llm(target_commitment_ids=ids, close_action="deleted")):
        response = _say(chat, "delete call mom")

    assert [x.id for x in response.closed or []] == [c.id]


def test_close_cannot_touch_another_users_commitment(
    chat: ChatService, service: CommitmentService, db_connection: Connection
) -> None:
    other = pg.insert_user(db_connection)
    c = service.create(other, CommitmentCreate(text="Someone else's task"))
    fake = _llm(target_commitment_ids=[str(c.id)], close_action="deleted")
    with patch(LLM_PATCH, return_value=fake):
        response = _say(chat, "delete that")

    assert response.closed is None
    assert service.get(other, c.id) is not None


def test_close_ignores_already_closed_commitment(
    chat: ChatService, service: CommitmentService
) -> None:
    c = _make(service, "Finish the deck")
    service.update(UID, c.id, CommitmentUpdate(status=CommitmentStatus.DONE))
    fake = _llm(target_commitment_ids=[str(c.id)], close_action="deleted")
    with patch(LLM_PATCH, return_value=fake):
        response = _say(chat, "delete the deck")

    assert response.closed is None
    assert service.get(UID, c.id) is not None


@pytest.mark.parametrize(
    "fields",
    [
        {"target_commitment_ids": [], "close_action": "deleted"},
        {"target_commitment_ids": None, "close_action": "done"},
        {"target_commitment_ids": [str(uuid4())], "close_action": "deleted"},
    ],
)
def test_close_with_nothing_applicable_replaces_reply(chat: ChatService, fields: dict) -> None:
    with patch(LLM_PATCH, return_value=_llm(**fields)):
        response = _say(chat, "delete it")

    assert response.intent == "close_commitment"
    assert response.closed is None
    assert response.close_action is None
    assert response.reply == ChatService._close_fallback_reply()


def test_close_without_action_changes_nothing(
    chat: ChatService, service: CommitmentService
) -> None:
    c = _make(service, "Call mom")
    with patch(LLM_PATCH, return_value=_llm(target_commitment_ids=[str(c.id)])):
        response = _say(chat, "call mom")

    assert response.closed is None
    assert service.get(UID, c.id).status == CommitmentStatus.OPEN


@pytest.mark.parametrize("action", ["delete", "complete", 3, ["deleted"]])
def test_close_with_unknown_action_falls_back_without_closing(
    chat: ChatService, service: CommitmentService, action: object
) -> None:
    """A drifted close_action is a no-op turn with the honest reply, not an error."""
    c = _make(service, "Call mom")
    with patch(
        LLM_PATCH, return_value=_llm(target_commitment_ids=[str(c.id)], close_action=action)
    ):
        response = _say(chat, "delete call mom")

    assert response.intent == "close_commitment"
    assert response.closed is None
    assert response.close_action is None
    assert response.reply == ChatService._close_fallback_reply()
    assert service.get(UID, c.id).status == CommitmentStatus.OPEN


def test_close_accepts_a_bare_string_id(chat: ChatService, service: CommitmentService) -> None:
    c = _make(service, "Call mom")
    fake = _llm(target_commitment_ids=str(c.id), close_action="deleted")
    with patch(LLM_PATCH, return_value=fake):
        response = _say(chat, "delete call mom")

    assert [x.id for x in response.closed or []] == [c.id]
    assert service.get(UID, c.id) is None


def test_close_skips_non_string_ids(chat: ChatService, service: CommitmentService) -> None:
    c = _make(service, "Call mom")
    ids = [42, {"id": str(c.id)}, None, str(c.id)]
    with patch(LLM_PATCH, return_value=_llm(target_commitment_ids=ids, close_action="done")):
        response = _say(chat, "done with call mom")

    assert [x.id for x in response.closed or []] == [c.id]
    assert service.get(UID, c.id).status == CommitmentStatus.DONE


def test_close_is_capped_per_message(
    chat: ChatService, service: CommitmentService, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "chat_max_close_targets", 2)
    made = [_make(service, f"Task {i}") for i in range(3)]
    fake = _llm(target_commitment_ids=[str(c.id) for c in made], close_action="deleted")
    with patch(LLM_PATCH, return_value=fake):
        response = _say(chat, "delete everything")

    assert len(response.closed or []) == 2
    assert len(service.list(UID, status=CommitmentStatus.OPEN)) == 1


def test_close_fields_absent_on_other_intents(chat: ChatService) -> None:
    fake = json.dumps({"intent": "general", "reply": "hey", "close_action": "deleted"})
    with patch(LLM_PATCH, return_value=fake):
        response = _say(chat, "hey")

    assert response.closed is None
    assert response.close_action is None


def test_prompt_offers_ids_and_kinds_for_close(
    chat: ChatService, service: CommitmentService
) -> None:
    c = _make(service, "Call mom")
    due = datetime.now(UTC) + timedelta(days=1)
    m = _make(service, "Meeting with Sam", due_at=due, kind=CommitmentKind.MEETING)
    with patch(LLM_PATCH, return_value=json.dumps({"intent": "general", "reply": "ok"})) as mock:
        _say(chat, "delete call mom")

    user_prompt = mock.call_args.kwargs["user_prompt"]
    assert f'id={c.id} "Call mom" (no due date)\n' in user_prompt
    assert f'id={m.id} "Meeting with Sam" due ' in user_prompt
    assert "kind=meeting" in user_prompt
    assert "close_commitment" in user_prompt


# ---------------------------------------------------------------------------
# With a day plan awaiting confirmation (ADR-0040)
# ---------------------------------------------------------------------------


def test_dropping_a_planned_todo_adjusts_the_plan(
    planning_chat: ChatService, service: CommitmentService
) -> None:
    """'Drop the emails' while a plan waits takes it out of the plan, not off the list."""
    emails = _make(service, "Answer emails")
    pending = _pending(("Finish the deck", None, "task"), ("Answer emails", emails.id, "task"))
    fake = _llm(target_commitment_ids=[str(emails.id)], close_action="abandoned")
    with (
        patch(LLM_PATCH, return_value=fake),
        patch(PLAN_LLM, return_value=_plan_reply("Finish the deck")) as plan_llm,
    ):
        response = _say(planning_chat, "drop the emails", pending_plan=pending)

    assert response.intent == "plan_day"
    assert [b.text for b in response.plan or []] == ["Finish the deck"]
    assert response.closed is None and response.close_action is None
    assert plan_llm.called
    assert service.get(UID, emails.id).status == CommitmentStatus.OPEN


def test_dropping_an_unlisted_plan_task_adjusts_the_plan(
    planning_chat: ChatService, service: CommitmentService
) -> None:
    """A plan-only task has no commitment id; a close that finds nothing is a plan change."""
    pending = _pending(("Finish the deck", None, "task"), ("Answer emails", None, "task"))
    fake = _llm(target_commitment_ids=[], close_action="abandoned")
    with (
        patch(LLM_PATCH, return_value=fake),
        patch(PLAN_LLM, return_value=_plan_reply("Finish the deck")),
    ):
        response = _say(planning_chat, "drop the emails", pending_plan=pending)

    assert response.intent == "plan_day"
    assert response.reply.endswith("Updated the plan.")


def test_finishing_a_todo_while_a_plan_waits_still_marks_it_done(
    planning_chat: ChatService, service: CommitmentService
) -> None:
    report = _make(service, "Finish the report")
    pending = _pending(("Finish the report", report.id, "task"), ("Gym", None, "task"))
    fake = _llm(target_commitment_ids=[str(report.id)], close_action="done")
    with patch(LLM_PATCH, return_value=fake), patch(PLAN_LLM) as plan_llm:
        response = _say(planning_chat, "I finished the report", pending_plan=pending)

    assert response.intent == "close_commitment"
    assert [x.id for x in response.closed or []] == [report.id]
    assert not plan_llm.called
    assert service.get(UID, report.id).status == CommitmentStatus.DONE


def test_cancelling_a_meeting_the_plan_only_shows_still_closes_it(
    planning_chat: ChatService, service: CommitmentService
) -> None:
    """A fixed block shows an existing meeting; cancelling it is a real close."""
    due = datetime.now(UTC) + timedelta(days=1, hours=3)
    meeting = _make(service, "Meeting with Sam", due_at=due, kind=CommitmentKind.MEETING)
    pending = _pending(("Gym", None, "task"), ("Meeting with Sam", meeting.id, "fixed"))
    fake = _llm(target_commitment_ids=[str(meeting.id)], close_action="abandoned")
    with patch(LLM_PATCH, return_value=fake), patch(PLAN_LLM) as plan_llm:
        response = _say(planning_chat, "cancel my meeting with Sam", pending_plan=pending)

    assert response.intent == "close_commitment"
    assert response.close_action == "abandoned"
    assert not plan_llm.called
    assert service.get(UID, meeting.id).status == CommitmentStatus.ABANDONED
