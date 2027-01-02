"""
test_chat_service_alarms.py — Alarms asked for in chat (ADR-0050).

The LLM is mocked at the chat_service import site; what is saved, the day an
alarm lands on, and what the reply claims are real. Alarms are switched on
here; test_chat_service_alarms_off.py covers them put away (ADR-0054).
"""

import json
from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.config import settings
from app.database import Connection
from app.models.chat import ChatRequest, ChatResponse
from app.models.commitment import CommitmentKind, CommitmentStatus, CommitmentUpdate
from app.repositories.commitment_repository import CommitmentRepository
from app.services.chat_service import ChatService
from app.services.commitment_service import CommitmentService
from tests import pg

LLM = "app.services.chat_service.call_llm"
UID = uuid4()
TZ = ZoneInfo("America/Toronto")
# A Tuesday morning, well ahead of the real clock so nothing is clamped to it.
NOW = datetime(2030, 5, 14, 7, 0, tzinfo=TZ)


def _at(day: int, hour: int, minute: int = 0) -> datetime:
    return datetime(2030, 5, day, hour, minute, tzinfo=TZ)


class Harness:
    """ChatService over the test database, at a chosen local time."""

    def __init__(self, conn: Connection) -> None:
        self.now = NOW
        self.llm_takes = timedelta(0)
        self.service = CommitmentService(CommitmentRepository(conn), clock=lambda: self.now)
        self.chat = ChatService(self.service, clock=lambda: self.now.astimezone(UTC))

    def say(self, message: str, **llm: object) -> ChatResponse:
        raw = json.dumps({"reply": "Alarm set for 3:33 PM.", **llm})

        def answer(**_: object) -> str:
            self.now += self.llm_takes
            return raw

        with patch(LLM, side_effect=answer):
            return self.chat.handle(UID, ChatRequest(message=message, timezone="America/Toronto"))

    def alarm(self, due_at: str | None, **llm: object) -> ChatResponse:
        fields = {"text": "Wake up", "kind": "alarm", **llm}
        return self.say("set an alarm", intent="add_commitment", due_at=due_at, **fields)


@pytest.fixture
def h(db_connection: Connection, monkeypatch: pytest.MonkeyPatch) -> Harness:
    monkeypatch.setattr(settings, "alarms_enabled", True)
    pg.insert_user(db_connection, UID)
    return Harness(db_connection)


def test_an_alarm_is_saved_as_an_alarm(h: Harness) -> None:
    response = h.alarm("2030-05-14T08:00:00", reminder_lead_minutes=15, duration_minutes=30)
    saved = response.commitment
    assert saved is not None
    assert saved.kind == "alarm"
    assert saved.due_at == _at(14, 8)
    assert (saved.reminder_lead_minutes, saved.duration_minutes, saved.focus) == (0, None, False)


@pytest.mark.parametrize(
    ("llm", "due_at", "reply"),
    [
        ({"due_at": "2030-05-14T08:00:00"}, _at(14, 8), "Alarm set for 8:00 AM today."),
        ({"due_at": "2030-05-15T06:30:00"}, _at(15, 6, 30), "Alarm set for 6:30 AM tomorrow."),
        (
            {"due_at": "2030-05-18T08:00:00"},
            _at(18, 8),
            "Alarm set for 8:00 AM on Saturday, May 18.",
        ),
        # Already past today, to the second, or days ago: the next such time.
        ({"due_at": "2030-05-14T06:59:00"}, _at(15, 6, 59), "Alarm set for 6:59 AM tomorrow."),
        ({"due_at": "2030-05-14T07:00:00"}, _at(15, 7), "Alarm set for 7:00 AM tomorrow."),
        ({"due_at": "2030-05-11T09:00:00"}, _at(14, 9), "Alarm set for 9:00 AM today."),
        (
            {"due_at": "2030-05-14T06:30:00", "recurrence": "daily"},
            _at(15, 6, 30),
            "Alarm set for 6:30 AM every day, starting tomorrow.",
        ),
        (
            {"due_at": "2030-05-14T06:30:00", "recurrence": "weekly"},
            _at(21, 6, 30),
            "Alarm set for 6:30 AM every Tuesday, starting Tuesday, May 21.",
        ),
        (
            {"due_at": "2030-05-15T09:00:00", "repeat_every_days": 3},
            _at(15, 9),
            "Alarm set for 9:00 AM every 3 days, starting tomorrow. First one: Wednesday, May 15.",
        ),
    ],
)
def test_the_reply_names_when_the_saved_alarm_rings(
    h: Harness, llm: dict, due_at: datetime, reply: str
) -> None:
    response = h.alarm(**llm)
    assert response.commitment is not None
    assert response.commitment.due_at == due_at
    assert response.reply == reply
    assert response.alarms == [response.commitment]


@pytest.mark.parametrize("due_at", [None, "sometime"])
def test_an_alarm_with_no_time_is_asked_about_and_not_saved(h: Harness, due_at: str | None) -> None:
    response = h.alarm(due_at, due_on="2030-05-15")
    assert (response.intent, response.clarify_kind) == ("clarify", "time")
    assert response.reply == "What time should the alarm ring?"
    assert (response.alarms, h.service.list(UID)) == ([], [])


def test_only_a_marked_item_is_an_alarm(h: Harness) -> None:
    """The mark is the LLM's: words in the message change nothing here."""
    response = h.say(
        "remind me at 3, no alarm",
        intent="add_commitment",
        text="Call mom",
        due_at="2030-05-14T15:00:00",
        kind="reminder",
        reply="Added a reminder.",
    )
    assert response.commitment is not None
    assert response.commitment.kind is CommitmentKind.REMINDER
    assert (response.alarms, response.reply) == ([], "Added a reminder.")


def test_several_alarms_and_other_things_in_one_message(h: Harness) -> None:
    six = {"text": "Wake up", "due_at": "2030-05-15T06:00:00", "kind": "alarm"}
    seven = {"text": "Leave", "due_at": "2030-05-15T07:00:00", "kind": "alarm"}
    todo = {"text": "Pack", "due_at": None, "kind": "todo"}
    only = h.say("two alarms", intent="add_commitment", items=[six, seven])
    assert only.reply == "Alarms set for 6:00 AM tomorrow and 7:00 AM tomorrow."
    assert [a.text for a in only.alarms] == ["Wake up", "Leave"]
    mixed = h.say("both", intent="add_commitment", items=[todo, six], reply="Added two.")
    assert mixed.reply == "Added two. Alarm set for 6:00 AM tomorrow."
    assert [a.text for a in mixed.alarms] == ["Wake up"]


def test_moving_an_alarm_past_todays_time_sets_the_next_one(h: Harness) -> None:
    alarm = h.alarm("2030-05-14T08:00:00").commitment
    assert alarm is not None
    moved = h.say(
        "make it 6:30",
        intent="modify_commitment",
        target_commitment_id=str(alarm.id),
        due_at="2030-05-14T06:30:00",
    )
    assert moved.reply == "Alarm set for 6:30 AM tomorrow."
    assert [a.due_at for a in moved.alarms] == [_at(15, 6, 30)]
    renamed = h.say(
        "call it gym",
        intent="modify_commitment",
        target_commitment_id=str(alarm.id),
        text="Gym",
        reply="Renamed.",
    )
    assert (renamed.reply, len(renamed.alarms)) == ("Renamed.", 1)


@pytest.mark.parametrize(
    ("day", "due_at", "reply"),
    [
        # 8:00 AM has passed today, so it is the next 8:00 AM, never "now".
        ("2030-05-14", _at(15, 8), "Alarm set for 8:00 AM tomorrow."),
        ("2030-05-17", _at(17, 8), "Alarm set for 8:00 AM on Friday, May 17."),
    ],
)
def test_moving_an_alarm_to_a_day_keeps_its_clock_time(
    h: Harness, day: str, due_at: datetime, reply: str
) -> None:
    alarm = h.alarm("2030-05-15T08:00:00").commitment
    assert alarm is not None
    h.now = _at(14, 14)
    moved = h.say(
        "move my alarm",
        intent="modify_commitment",
        target_commitment_id=str(alarm.id),
        due_on=day,
    )
    assert [a.due_at for a in moved.alarms] == [due_at]
    assert moved.reply == reply


def test_a_slow_answer_does_not_move_an_alarm_a_day(h: Harness) -> None:
    """Its time passes while the LLM works; the phone then rings it at once."""
    h.now, h.llm_takes = _at(14, 7, 59) + timedelta(seconds=57), timedelta(seconds=5)
    added = h.alarm("2030-05-14T08:00:00")
    assert [a.due_at for a in added.alarms] == [_at(14, 8)]
    assert added.reply == "Alarm set for 8:00 AM today."
    h.now = _at(14, 23, 58) + timedelta(seconds=58)
    late = h.alarm("2030-05-15T23:59:00").commitment
    assert late is not None

    def move(**when: str) -> ChatResponse:
        h.now, h.llm_takes = _at(14, 23, 58) + timedelta(seconds=58), timedelta(minutes=2)
        return h.say(
            "move it", intent="modify_commitment", target_commitment_id=str(late.id), **when
        )

    for when in ({"due_on": "2030-05-14"}, {"due_at": "2030-05-14T23:59:00"}):
        h.service.update(UID, late.id, CommitmentUpdate(due_at=_at(15, 23, 59)), TZ)
        moved = move(**when)
        assert [a.due_at for a in moved.alarms] == [_at(14, 23, 59)]
        assert moved.reply == "Alarm set for 11:59 PM today."


def test_renaming_a_ringing_alarm_with_its_time_repeated(h: Harness) -> None:
    alarm = h.alarm("2030-05-14T08:00:00").commitment
    assert alarm is not None
    h.now = _at(14, 8, 3)
    renamed = h.say(
        "call it gym",
        intent="modify_commitment",
        target_commitment_id=str(alarm.id),
        text="Gym",
        due_at="2030-05-14T08:00:00",
        reply="Renamed.",
    )
    assert [(a.text, a.due_at) for a in renamed.alarms] == [("Gym", _at(14, 8))]
    assert renamed.reply == "Renamed."


def test_turning_things_into_alarms_and_back(h: Harness) -> None:
    def change(target: object, **llm: object) -> ChatResponse:
        return h.say("x", intent="modify_commitment", target_commitment_id=str(target), **llm)

    timed = h.say(
        "x",
        intent="add_commitment",
        text="Call mom",
        due_at="2030-05-14T15:00:00",
        kind="todo",
        reminder_phrase="You said you'd call mom. Starting?",
    ).commitment
    untimed = h.say("x", intent="add_commitment", text="Read", kind="todo").commitment
    assert timed is not None and untimed is not None
    alarm = change(timed.id, kind="alarm")
    assert alarm.reply == "Alarm set for 3:00 PM today."
    assert alarm.alarms[0].reminder_phrase is None
    assert change(untimed.id, kind="alarm").reply == "What time should the alarm ring?"
    assert change("nope", kind="alarm").intent == "clarify"
    back = change(timed.id, kind="reminder", reply="It's a reminder now.")
    assert (back.reply, back.alarms) == ("It's a reminder now.", [])


def test_cancel_my_alarm(h: Harness) -> None:
    alarm = h.alarm("2030-05-15T08:00:00", recurrence="daily").commitment
    assert alarm is not None
    raw = {
        "intent": "close_commitment",
        "target_commitment_ids": [str(alarm.id)],
        "close_action": "abandoned",
        "reply": "Turned off your 8:00 AM alarm.",
    }
    with patch(LLM, return_value=json.dumps(raw)) as call:
        response = h.chat.handle(
            UID, ChatRequest(message="cancel my 8 am alarm", timezone="America/Toronto")
        )
    assert (
        "due 2030-05-15T08:00:00, recurrence=daily, kind=alarm"
        in (call.call_args.kwargs["user_prompt"])
    )
    assert [c.id for c in response.closed or []] == [alarm.id]
    after = h.service.get(UID, alarm.id)
    assert after is not None and after.status is CommitmentStatus.ABANDONED
