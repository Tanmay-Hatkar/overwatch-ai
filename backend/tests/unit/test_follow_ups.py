"""
test_follow_ups.py — Follow-ups as day tasks (ADR-0047) in CommitmentService.

A fixed clock stands in for "now", so each test states the user's local day.
Covers the dates (month and year ends, the user's timezone, a late finish),
that finishing never makes a second copy, the two questions, and that daily
and weekly routines behave as before.
"""

from datetime import UTC, date, datetime, timedelta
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
from app.services.commitment_service import CommitmentService
from app.services.day_plan_service import DayPlanService
from tests import pg

UID = uuid4()
TORONTO = ZoneInfo("America/Toronto")
AUCKLAND = ZoneInfo("Pacific/Auckland")


class Clock:
    """A clock the test moves by hand."""

    def __init__(self) -> None:
        self.now = datetime(2026, 12, 28, 15, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def set_local(self, tz: ZoneInfo, *parts: int) -> None:
        self.now = datetime(*parts, tzinfo=tz)


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def service(db_connection: Connection, clock: Clock) -> CommitmentService:
    pg.insert_user(db_connection, UID)
    return CommitmentService(CommitmentRepository(db_connection), clock=clock)


def _follow_up(
    service: CommitmentService, tz: ZoneInfo = TORONTO, every: int | None = 4, **fields: object
) -> CommitmentResponse:
    payload = CommitmentCreate(
        text="Follow up with Acme",
        kind=CommitmentKind.FOLLOW_UP,
        repeat_every_days=every,
        **fields,
    )
    return service.create(UID, payload, tz)


def _finish(
    service: CommitmentService, c: CommitmentResponse, tz: ZoneInfo = TORONTO
) -> CommitmentResponse:
    updated = service.update(UID, c.id, CommitmentUpdate(status=CommitmentStatus.DONE), tz)
    assert updated is not None
    return updated


# ---------------------------------------------------------------------------
# The first day
# ---------------------------------------------------------------------------


def test_every_4_days_starts_4_days_from_today_with_no_time_or_reminder(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2026, 12, 29, 10, 0)
    c = _follow_up(service, reminder_lead_minutes=15, reminder_phrase="You said you'd follow up")
    assert c.due_on == date(2027, 1, 2)  # across the month and year end
    assert c.due_at is None
    assert (c.reminder_lead_minutes, c.reminder_phrase) == (0, None)
    assert c.recurrence == Recurrence.EVERY_N_DAYS
    assert c.repeat_every_days == 4


@pytest.mark.parametrize(
    ("today", "every", "expected"),
    [
        ((2026, 1, 30), 4, date(2026, 2, 3)),
        ((2027, 2, 26), 4, date(2027, 3, 2)),  # not a leap year
        ((2028, 2, 26), 4, date(2028, 3, 1)),  # a leap year
        ((2026, 1, 31), 60, date(2026, 4, 1)),
        ((2026, 1, 30), 2, date(2026, 2, 1)),
    ],
)
def test_first_day_across_month_ends(
    service: CommitmentService, clock: Clock, today: tuple[int, ...], every: int, expected: date
) -> None:
    clock.set_local(TORONTO, *today, 9, 0)
    assert _follow_up(service, every=every).due_on == expected


def test_today_is_the_users_day_not_utcs(service: CommitmentService, clock: Clock) -> None:
    # 9pm on the 28th in Toronto is the 29th in UTC and in Auckland.
    clock.set_local(TORONTO, 2026, 12, 28, 21, 0)
    assert _follow_up(service, TORONTO).due_on == date(2027, 1, 1)
    assert _follow_up(service, AUCKLAND).due_on == date(2027, 1, 2)


def test_a_follow_up_with_no_day_and_no_repeat_is_for_today(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2026, 12, 28, 10, 0)
    c = _follow_up(service, every=None)
    assert (c.due_on, c.recurrence) == (date(2026, 12, 28), Recurrence.NONE)


def test_a_stated_day_is_kept(service: CommitmentService) -> None:
    assert _follow_up(service, due_on=date(2027, 1, 15)).due_on == date(2027, 1, 15)


def test_a_stated_time_is_kept_with_its_reminder(service: CommitmentService) -> None:
    due = datetime(2027, 1, 5, 10, 0, tzinfo=TORONTO)
    c = _follow_up(service, due_at=due, reminder_lead_minutes=10)
    assert (c.due_at, c.due_on, c.reminder_lead_minutes) == (due, None, 10)


def test_other_things_can_repeat_every_n_days_starting_today(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2026, 12, 28, 10, 0)
    c = service.create(UID, CommitmentCreate(text="Water plants", repeat_every_days=3), TORONTO)
    assert c.due_on == date(2026, 12, 28)
    assert _finish(service, c).due_on == date(2026, 12, 31)


@pytest.mark.parametrize("every", [1, 61, 0, -4])
def test_n_must_be_2_to_60(every: int) -> None:
    with pytest.raises(ValueError):
        CommitmentCreate(text="x", repeat_every_days=every)


# ---------------------------------------------------------------------------
# Finishing one
# ---------------------------------------------------------------------------


def test_the_next_one_counts_from_the_day_it_was_done(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2027, 1, 20, 10, 0)
    c = _follow_up(service)
    assert c.due_on == date(2027, 1, 24)
    clock.set_local(TORONTO, 2027, 1, 28, 23, 30)  # 4 days late; already the 29th in UTC
    done = _finish(service, c)
    assert done.due_on == date(2027, 2, 1)
    assert (done.status, done.times_done) == (CommitmentStatus.OPEN, 1)


def test_finishing_early_also_counts_from_that_day(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2027, 1, 4, 10, 0)
    c = _follow_up(service)
    clock.set_local(TORONTO, 2027, 1, 5, 10, 0)
    assert _finish(service, c).due_on == date(2027, 1, 9)


def test_there_is_only_ever_one_copy(service: CommitmentService, clock: Clock) -> None:
    c = _follow_up(service)
    clock.now += timedelta(days=30)  # left unfinished for a month
    assert [x.id for x in service.list(UID)] == [c.id]
    _finish(service, c)
    _finish(service, c)
    assert [x.id for x in service.list(UID)] == [c.id]


def test_a_timed_one_keeps_its_local_time_across_a_clock_change(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2027, 3, 12, 11, 0)
    c = _follow_up(service, due_at=datetime(2027, 3, 12, 10, 0, tzinfo=TORONTO))
    done = _finish(service, c)  # clocks go forward on 2027-03-14
    assert done.due_at == datetime(2027, 3, 16, 10, 0, tzinfo=TORONTO)
    assert done.due_on is None


def test_a_one_off_follow_up_is_simply_done(service: CommitmentService) -> None:
    done = _finish(service, _follow_up(service, every=None))
    assert (done.status, done.follow_up_questions) == (CommitmentStatus.DONE, [])


def test_a_weekly_follow_up_keeps_its_weekday(service: CommitmentService, clock: Clock) -> None:
    monday = date(2027, 1, 4)
    clock.set_local(TORONTO, 2027, 1, 6, 10, 0)  # done on the Wednesday
    c = _follow_up(service, every=None, due_on=monday, recurrence=Recurrence.WEEKLY)
    assert _finish(service, c).due_on == date(2027, 1, 11)


def test_untimed_daily_routines_still_just_reopen(service: CommitmentService) -> None:
    c = service.create(UID, CommitmentCreate(text="Stretch", recurrence=Recurrence.DAILY))
    done = _finish(service, c)
    assert (done.status, done.due_at, done.due_on) == (CommitmentStatus.OPEN, None, None)
    assert done.follow_up_questions == []


def test_undo_puts_the_day_and_the_count_back(service: CommitmentService) -> None:
    c = _follow_up(service)
    _finish(service, c)
    undo = CommitmentUpdate(status=CommitmentStatus.OPEN, due_on=c.due_on, times_done=0)
    back = service.update(UID, c.id, undo, TORONTO)
    assert back is not None
    assert (back.due_on, back.times_done, back.repeat_every_days) == (c.due_on, 0, 4)


# ---------------------------------------------------------------------------
# Changing one
# ---------------------------------------------------------------------------


def test_a_time_replaces_the_day_and_a_day_replaces_the_time(service: CommitmentService) -> None:
    c = _follow_up(service)
    due = datetime(2027, 1, 5, 10, 0, tzinfo=UTC)
    timed = service.update(
        UID, c.id, CommitmentUpdate(due_at=due, duration_minutes=30, reminder_lead_minutes=5)
    )
    assert timed is not None and (timed.due_at, timed.due_on) == (due, None)
    day = service.update(UID, c.id, CommitmentUpdate(due_on=date(2027, 1, 8)))
    assert day is not None and (day.due_at, day.due_on) == (None, date(2027, 1, 8))
    assert (day.duration_minutes, day.reminder_lead_minutes) == (None, 0)


def test_clearing_a_follow_ups_time_leaves_it_on_that_day(service: CommitmentService) -> None:
    c = _follow_up(service, due_at=datetime(2027, 1, 5, 22, 0, tzinfo=TORONTO))
    cleared = service.update(UID, c.id, CommitmentUpdate(due_at=None), TORONTO)
    assert cleared is not None and (cleared.due_at, cleared.due_on) == (None, date(2027, 1, 5))


def test_a_todo_made_a_repeating_follow_up_gets_a_day(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2027, 1, 4, 10, 0)
    todo = service.create(UID, CommitmentCreate(text="Email Sam"))
    changes = CommitmentUpdate(kind=CommitmentKind.FOLLOW_UP, repeat_every_days=5)
    changed = service.update(UID, todo.id, changes, TORONTO)
    assert changed is not None and changed.due_on == date(2027, 1, 9)


def test_a_new_interval_leaves_the_next_day_alone(service: CommitmentService) -> None:
    c = _follow_up(service)
    changed = service.update(UID, c.id, CommitmentUpdate(repeat_every_days=7))
    assert changed is not None and (changed.due_on, changed.repeat_every_days) == (c.due_on, 7)


def test_dropping_the_repeat_clears_n(service: CommitmentService) -> None:
    c = _follow_up(service)
    changed = service.update(UID, c.id, CommitmentUpdate(recurrence=Recurrence.NONE))
    assert changed is not None
    assert (changed.recurrence, changed.repeat_every_days) == (Recurrence.NONE, None)


# ---------------------------------------------------------------------------
# The two questions
# ---------------------------------------------------------------------------


def _asked(c: CommitmentResponse) -> list[str]:
    return [q.kind for q in c.follow_up_questions]


def test_a_sunday_is_asked_about_and_not_moved(service: CommitmentService, clock: Clock) -> None:
    clock.set_local(TORONTO, 2026, 12, 30, 10, 0)
    c = _follow_up(service)
    assert c.due_on == date(2027, 1, 3)  # a Sunday, and it stays there
    assert _asked(c) == ["sunday"]
    question = c.follow_up_questions[0]
    assert "Sunday, Jan 3. Move it to Monday?" in question.text
    assert question.answers[0].changes == {"due_on": "2027-01-04"}
    assert question.answers[1].changes is None
    # Asked once: reading it again asks nothing, and nothing has moved.
    again = service.get(UID, c.id)
    assert again is not None and (again.due_on, again.follow_up_questions) == (c.due_on, [])


def test_finishing_onto_a_sunday_asks_too_and_the_answer_moves_it(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2027, 1, 2, 10, 0)
    c = _follow_up(service)
    clock.set_local(TORONTO, 2027, 1, 6, 10, 0)
    done = _finish(service, c)
    assert (_asked(done), done.due_on) == (["sunday"], date(2027, 1, 10))
    moved = service.update(
        UID, c.id, CommitmentUpdate(**done.follow_up_questions[0].answers[0].changes), TORONTO
    )
    assert moved is not None and moved.due_on == date(2027, 1, 11)


def test_a_timed_follow_up_moves_to_monday_at_the_same_time(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2027, 1, 6, 10, 0)
    c = _follow_up(service, due_at=datetime(2027, 1, 6, 9, 30, tzinfo=TORONTO))
    answer = _finish(service, c).follow_up_questions[0].answers[0]
    assert answer.changes == {"due_at": "2027-01-11T09:30:00-05:00"}


def test_a_sunday_the_user_chose_is_not_questioned(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2027, 1, 4, 10, 0)
    assert _asked(_follow_up(service, due_on=date(2027, 1, 10))) == []


def test_only_the_third_finish_asks_whether_to_go_on(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2027, 1, 4, 10, 0)  # +7 days is never a Sunday
    c = _follow_up(service, every=7)
    asked = []
    for _ in range(4):
        c = _finish(service, c)
        asked.append(_asked(c))
    assert asked == [[], [], ["no_reply"], []]


def test_let_it_go_ends_the_series(service: CommitmentService, clock: Clock) -> None:
    clock.set_local(TORONTO, 2027, 1, 4, 10, 0)
    c = _follow_up(service, every=7)
    for _ in range(3):
        c = _finish(service, c)
    keep, let_go = c.follow_up_questions[0].answers
    assert keep.changes is None
    ended = service.update(UID, c.id, CommitmentUpdate(**let_go.changes), TORONTO)
    assert ended is not None and ended.status == CommitmentStatus.ABANDONED
    assert service.list(UID, status=CommitmentStatus.OPEN) == []


def test_both_questions_come_no_reply_first(service: CommitmentService, clock: Clock) -> None:
    clock.set_local(TORONTO, 2027, 1, 6, 10, 0)
    c = _follow_up(service)
    c = _finish(service, _finish(service, c))
    assert _asked(_finish(service, c)) == ["no_reply", "sunday"]


def test_other_repeating_things_are_never_questioned(
    service: CommitmentService, clock: Clock
) -> None:
    clock.set_local(TORONTO, 2027, 1, 6, 10, 0)
    c = service.create(UID, CommitmentCreate(text="Water plants", repeat_every_days=4), TORONTO)
    for _ in range(3):
        c = _finish(service, c)
        assert _asked(c) == []


# ---------------------------------------------------------------------------
# No buzz, and no surprise time
# ---------------------------------------------------------------------------


def test_a_day_task_is_never_a_stale_check_candidate(service: CommitmentService) -> None:
    _follow_up(service, due_on=date(2026, 12, 20))
    todo = service.create(UID, CommitmentCreate(text="Plain todo"))
    later = datetime.now(UTC) + timedelta(days=30)
    candidates = service.list_stale_candidates(UID, later, later.date())
    assert [c.id for c in candidates] == [todo.id]


def test_the_day_planner_never_gives_a_follow_up_a_time(service: CommitmentService) -> None:
    _follow_up(service, every=None)
    todo = service.create(UID, CommitmentCreate(text="Plain todo"))
    assert [c.id for c in DayPlanService(service).unscheduled(UID)] == [todo.id]
