"""
test_chat_service_alarms_off.py — Alarms put away (ADR-0054): what the LLM
marks as one is saved as a reminder, and the reply says so.
"""

from datetime import datetime

import pytest

from app.config import settings
from app.database import Connection
from app.models.commitment import CommitmentCreate, CommitmentKind
from tests import pg
from tests.unit.test_chat_service_alarms import TZ, UID, Harness, _at


@pytest.fixture
def h(db_connection: Connection, monkeypatch: pytest.MonkeyPatch) -> Harness:
    monkeypatch.setattr(settings, "alarms_enabled", False)
    pg.insert_user(db_connection, UID)
    return Harness(db_connection)


def _save(h: Harness, **fields: object) -> str:
    return str(h.service.create(UID, CommitmentCreate(**fields), TZ).id)


def test_alarms_are_off_unless_switched_on() -> None:
    assert type(settings).model_fields["alarms_enabled"].default is False


@pytest.mark.parametrize(
    ("llm", "due_at", "reply"),
    [
        ({"due_at": "2030-05-14T08:00:00"}, _at(14, 8), "I'll remind you at 8:00 AM today."),
        # Already past today: the next such time, as an alarm would be.
        ({"due_at": "2030-05-14T06:30:00"}, _at(15, 6, 30), "I'll remind you at 6:30 AM tomorrow."),
        (
            {"due_at": "2030-05-14T06:30:00", "recurrence": "daily"},
            _at(15, 6, 30),
            "I'll remind you at 6:30 AM every day, starting tomorrow.",
        ),
    ],
)
def test_an_alarm_becomes_a_reminder_at_that_time(
    h: Harness, llm: dict, due_at: datetime, reply: str
) -> None:
    response = h.alarm(**llm, reminder_lead_minutes=15, duration_minutes=30, focus=True)
    saved = response.commitment
    assert saved is not None
    assert (saved.kind, saved.due_at) == (CommitmentKind.REMINDER, due_at)
    assert (saved.reminder_lead_minutes, saved.duration_minutes, saved.focus) == (0, None, False)
    assert (response.reply, response.alarms) == (reply, [])


def test_no_time_is_asked_about_without_the_word_alarm(h: Harness) -> None:
    response = h.alarm(None)
    assert (response.intent, response.reply) == ("clarify", "What time should I remind you?")
    assert h.service.list(UID) == []


def test_the_reply_never_repeats_the_llms_claim(h: Harness) -> None:
    six = {"text": "Wake up", "due_at": "2030-05-15T06:00:00", "kind": "alarm"}
    seven = {"text": "Leave", "due_at": "2030-05-15T07:00:00", "kind": "alarm"}
    todo = {"text": "Pack", "due_at": None, "kind": "todo"}
    both = h.say("two", intent="add_commitment", items=[six, seven])
    assert both.reply == "I'll remind you at 6:00 AM tomorrow and 7:00 AM tomorrow."
    mixed = h.say("mixed", intent="add_commitment", items=[todo, six])
    assert mixed.reply == "I'll remind you at 6:00 AM tomorrow. Also saved: Pack."
    assert {c.kind for c in h.service.list(UID)} == {CommitmentKind.REMINDER, CommitmentKind.TODO}


def test_other_replies_stay_the_llms(h: Harness) -> None:
    plain = h.say(
        "remind me at 3",
        intent="add_commitment",
        text="Call mom",
        due_at="2030-05-14T15:00:00",
        kind="reminder",
        reply="Added.",
    )
    assert plain.reply == "Added."


@pytest.mark.parametrize(
    ("due_at", "when"),
    [(_at(14, 15), "3:00 PM today"), (_at(14, 6), "6:00 AM tomorrow")],
)
def test_make_it_an_alarm_makes_it_a_reminder(h: Harness, due_at: datetime, when: str) -> None:
    target = _save(h, text="Call mom", due_at=due_at, focus=True)
    response = h.say("x", intent="modify_commitment", target_commitment_id=target, kind="alarm")
    assert response.commitment is not None
    assert response.commitment.kind is CommitmentKind.REMINDER
    assert response.commitment.focus is False
    assert (response.reply, response.alarms) == (f"I'll remind you at {when}.", [])


def test_an_alarm_saved_before_can_still_be_moved(h: Harness) -> None:
    target = _save(h, text="Wake up", due_at=_at(15, 8), kind=CommitmentKind.ALARM)
    moved = h.say(
        "make it 6:30",
        intent="modify_commitment",
        target_commitment_id=target,
        due_at="2030-05-15T06:30:00",
        kind="alarm",
    )
    assert [(a.kind, a.due_at) for a in moved.alarms] == [(CommitmentKind.ALARM, _at(15, 6, 30))]
    assert moved.reply == "Alarm set for 6:30 AM tomorrow."
