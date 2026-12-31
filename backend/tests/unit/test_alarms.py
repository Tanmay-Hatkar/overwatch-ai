"""
test_alarms.py — What makes an alarm an alarm (ADR-0050): the pure rules in
alarm_rules, and what CommitmentService does with one.
"""

from datetime import UTC, date, datetime
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.database import Connection
from app.models.commitment import (
    CommitmentCreate,
    CommitmentKind,
    CommitmentResponse,
    CommitmentStatus,
    CommitmentUpdate,
    Recurrence,
)
from app.repositories.commitment_repository import CommitmentRepository
from app.services.alarm_rules import next_ring, ring_after_done
from app.services.commitment_service import CommitmentService
from tests import pg

UID = uuid4()
TZ = ZoneInfo("America/Toronto")
DAILY, WEEKLY, ONCE = Recurrence.DAILY, Recurrence.WEEKLY, Recurrence.NONE


def _at(day: int, hour: int, minute: int = 0, month: int = 5) -> datetime:
    return datetime(2030, month, day, hour, minute, tzinfo=TZ)


@pytest.mark.parametrize(
    ("due", "recurrence", "now", "expected"),
    [
        (_at(14, 8), ONCE, _at(14, 7), _at(14, 8)),
        (_at(14, 8), ONCE, _at(14, 8), _at(15, 8)),
        (_at(1, 8), DAILY, _at(14, 7), _at(14, 8)),
        (_at(1, 8), DAILY, _at(14, 9), _at(15, 8)),
        (_at(1, 8), WEEKLY, _at(14, 9), _at(15, 8)),  # both Wednesdays
        (_at(8, 8), WEEKLY, _at(15, 9), _at(22, 8)),
        # The clock goes forward on Mar 10 and back on Nov 3: still 8 AM.
        (_at(9, 8, month=3), DAILY, _at(9, 9, month=3), _at(10, 8, month=3)),
        (_at(2, 8, month=11), DAILY, _at(2, 9, month=11), _at(3, 8, month=11)),
    ],
)
def test_next_ring(
    due: datetime, recurrence: Recurrence, now: datetime, expected: datetime
) -> None:
    ring = next_ring(due.astimezone(UTC), recurrence, now, TZ)
    assert ring == expected
    assert ring.astimezone(TZ).hour == 8


@pytest.mark.parametrize(
    ("due", "now", "expected"),
    [
        (_at(14, 8), _at(14, 8, 1), _at(15, 8)),
        (_at(15, 8), _at(14, 8, 2), _at(15, 8)),  # the same Stop, sent twice
        (_at(14, 8), _at(14, 7, 50), _at(15, 8)),  # ticked off just before it rang
        (_at(10, 8), _at(14, 9), _at(15, 8)),
    ],
)
def test_a_stopped_daily_alarm_moves_once(due: datetime, now: datetime, expected: datetime) -> None:
    assert ring_after_done(due.astimezone(UTC), DAILY, now, TZ) == expected


class Alarms:
    """CommitmentService with a settable clock, and shorthands for one user."""

    def __init__(self, conn: Connection) -> None:
        self.now = _at(14, 7)
        self.repo = CommitmentRepository(conn)
        self.service = CommitmentService(self.repo, clock=lambda: self.now)

    def add(self, **fields: object) -> CommitmentResponse:
        payload = {"text": "Wake up", "kind": "alarm", "due_at": _at(14, 8), **fields}
        return self.service.create(UID, CommitmentCreate(**payload), TZ)

    def patch(self, target: CommitmentResponse, **fields: object) -> CommitmentResponse:
        updated = self.service.update(UID, target.id, CommitmentUpdate(**fields), TZ)
        assert updated is not None
        return updated


@pytest.fixture
def alarms(db_connection: Connection) -> Alarms:
    pg.insert_user(db_connection, UID)
    return Alarms(db_connection)


def test_an_alarm_has_no_length_guard_lead_phrase_or_star(alarms: Alarms) -> None:
    starred = alarms.add(kind="todo", must_do=True)
    extras = {
        "duration_minutes": 30,
        "focus": True,
        "reminder_lead_minutes": 10,
        "reminder_phrase": "Up?",
        "must_do": True,
    }
    created = alarms.add(**extras)
    changed = alarms.patch(alarms.add(kind="todo", **{**extras, "must_do": False}), kind="alarm")
    patched = alarms.patch(created, **extras)
    for alarm in (created, changed, patched):
        assert alarm.kind is CommitmentKind.ALARM
        assert (alarm.duration_minutes, alarm.focus) == (None, False)
        assert (alarm.reminder_lead_minutes, alarm.reminder_phrase) == (0, None)
        assert alarm.must_do is False
    still = alarms.service.get(UID, starred.id)
    assert still is not None and still.must_do is True


def test_an_alarm_without_a_time_is_a_reminder(alarms: Alarms) -> None:
    assert alarms.add(due_at=None).kind is CommitmentKind.REMINDER
    cleared = alarms.patch(alarms.add(), due_at=None)
    assert (cleared.kind, cleared.due_at) == (CommitmentKind.REMINDER, None)
    moved = alarms.patch(alarms.add(), due_on=date(2030, 5, 20))
    assert (moved.kind, moved.due_on) == (CommitmentKind.REMINDER, date(2030, 5, 20))
    assert alarms.patch(alarms.add(kind="todo", due_at=None), kind="alarm").kind is (
        CommitmentKind.REMINDER
    )


def test_a_time_already_past_is_the_next_such_time(alarms: Alarms) -> None:
    assert alarms.add(due_at=_at(14, 6)).due_at == _at(15, 6)
    assert alarms.patch(alarms.add(), due_at=_at(14, 6)).due_at == _at(15, 6)
    late = alarms.add(kind="todo", due_at=_at(14, 6))
    assert late.due_at == _at(14, 6)
    assert alarms.patch(late, kind="alarm").due_at == _at(15, 6)
    # A rename moves nothing, even while it is ringing.
    ringing = alarms.add()
    alarms.now = _at(14, 8, 1)
    assert alarms.patch(ringing, text="Gym").due_at == _at(14, 8)


@pytest.mark.parametrize("recurrence", ["none", "daily"])
def test_saving_an_alarm_with_its_time_unchanged_moves_nothing(
    alarms: Alarms, recurrence: str
) -> None:
    """The edit sheet always sends the time, in whole milliseconds."""
    due = _at(14, 8).replace(microsecond=250_400)
    alarm = alarms.add(due_at=due, recurrence=recurrence)
    alarms.now = _at(14, 8, 3)  # ringing, or snoozed until 8:11
    sent = due.replace(microsecond=250_000)
    renamed = alarms.patch(alarm, text="Gym", kind="alarm", due_at=sent)
    assert (renamed.text, renamed.due_at) == ("Gym", due)
    assert alarms.patch(alarm, due_at=_at(14, 8, 2)).due_at == _at(15, 8, 2)


def test_stopping_an_alarm(alarms: Alarms) -> None:
    once, daily, weekly = (alarms.add(recurrence=r) for r in ("none", "daily", "weekly"))
    alarms.now = _at(14, 8, 1)
    assert alarms.patch(once, status="done").status is CommitmentStatus.DONE
    rolled = alarms.patch(daily, status="done")
    assert (rolled.status, rolled.due_at, rolled.times_done) == (
        CommitmentStatus.OPEN,
        _at(15, 8),
        1,
    )
    again = alarms.patch(daily, status="done")
    assert (again.due_at, again.times_done) == (_at(15, 8), 1)
    assert alarms.patch(weekly, status="done").due_at == _at(21, 8)


@pytest.mark.parametrize(
    ("repeat", "next_day"),
    [({"recurrence": "daily"}, 15), ({"recurrence": "weekly"}, 21), ({"repeat_every_days": 3}, 17)],
)
def test_undoing_a_done_restores_the_alarm_so_it_can_be_done_again(
    alarms: Alarms, repeat: dict, next_day: int
) -> None:
    def state(alarm: CommitmentResponse) -> tuple:
        return alarm.status, alarm.due_at, alarm.times_done, alarm.last_done_on

    alarm = alarms.add(**repeat)
    before = (CommitmentStatus.OPEN, _at(14, 8), 0, None)
    done = (CommitmentStatus.OPEN, _at(next_day, 8), 1, date(2030, 5, 14))
    assert state(alarm) == before
    alarms.now = _at(14, 8, 2)
    assert state(alarms.patch(alarm, status="done")) == done
    alarms.now = _at(14, 8, 4)
    undone = alarms.patch(
        alarm, status="open", due_at=alarm.due_at, times_done=0, last_done_on=None
    )
    assert state(undone) == before
    assert state(alarms.patch(alarm, status="done")) == done
    # A move sends no status: a time already past is still the next such time.
    assert alarms.patch(alarm, due_at=_at(14, 7)).due_at == (
        _at(21, 7) if repeat.get("recurrence") == "weekly" else _at(15, 7)
    )


def test_a_stop_sent_again_after_midnight_skips_no_day(alarms: Alarms) -> None:
    late = _at(14, 23, 55)
    alarm = alarms.add(due_at=late, recurrence="daily")
    alarms.now = _at(14, 23, 58)
    assert alarms.patch(alarm, status="done", occurrence_due_at=late).due_at == _at(15, 23, 55)
    alarms.now = _at(15, 0, 1)
    again = alarms.patch(alarm, status="done", occurrence_due_at=late)
    assert (again.due_at, again.times_done) == (_at(15, 23, 55), 1)


def test_an_alarm_can_become_something_else(alarms: Alarms) -> None:
    assert alarms.patch(alarms.add(), kind="reminder").kind is CommitmentKind.REMINDER
    meeting = alarms.patch(alarms.add(), kind="meeting")
    assert (meeting.kind, meeting.duration_minutes) == (CommitmentKind.MEETING, 30)


def test_an_alarm_is_never_asked_about(alarms: Alarms) -> None:
    alarms.add()
    todo = alarms.add(kind="todo")
    found = alarms.repo.list_stale_candidates(
        UID, datetime(2031, 1, 1, tzinfo=UTC), date(2031, 1, 1)
    )
    assert [c.id for c in found] == [todo.id]
