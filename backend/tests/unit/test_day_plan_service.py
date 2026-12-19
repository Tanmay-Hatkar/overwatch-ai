"""
test_day_plan_service.py — DayPlanService (ADR-0040): proposing a plan for
the rest of today, and locking one in.

The LLM is mocked at the import site in day_plan_service. Proposals take an
explicit `now_local`, so the "today" under test is a fixed day a few days
ahead (in UTC) and nothing depends on the time the suite runs. Lock-in uses
the real clock, so its blocks sit on that future day unless a test is about
blocks that are over or running.
"""

import json
from datetime import UTC, date, datetime, time, timedelta
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.config import settings
from app.database import Connection
from app.models.chat import ChatTurn
from app.models.commitment import CommitmentCreate, CommitmentKind, Recurrence
from app.models.day_plan import PlanBlock
from app.models.event import CalendarEvent
from app.providers.calendar_provider import CalendarProvider
from app.services.calendar_service import CalendarService
from app.services.commitment_service import CommitmentService
from app.services.day_plan_service import DayPlanError, DayPlanService, spoken_time
from tests import pg

LLM_PATCH = "app.services.day_plan_service.call_llm"
TZ = ZoneInfo("UTC")
UID = uuid4()
DAY = (datetime.now(UTC) + timedelta(days=3)).date()
NOW = datetime.combine(DAY, time(8, 0), tzinfo=TZ)


def _at(hour: int, minute: int = 0, day: date = DAY) -> datetime:
    """An aware instant on the test day."""
    return datetime.combine(day, time(hour, minute), tzinfo=TZ)


class _OneMeetingProvider(CalendarProvider):
    """A calendar with a 10:00-10:30 standup and an all-day event on DAY."""

    source_name = "fake"

    def is_configured(self) -> bool:
        return True

    def list_events_for_date(self, target_date: date) -> list[CalendarEvent]:
        return self.list_events_for_range(target_date, target_date)

    def list_events_for_range(self, start_date: date, end_date: date) -> list[CalendarEvent]:
        if not start_date <= DAY <= end_date:
            return []
        return [
            CalendarEvent(
                id="e1", source="fake", title="Standup", start_at=_at(10), end_at=_at(10, 30)
            ),
            CalendarEvent(
                id="e2",
                source="fake",
                title="Holiday",
                start_at=_at(0),
                end_at=_at(23, 59),
                all_day=True,
            ),
        ]


@pytest.fixture(autouse=True)
def _uid_user(db_connection: Connection) -> None:
    """UID owns this module's rows; the schema requires that user to exist."""
    pg.insert_user(db_connection, UID)


@pytest.fixture
def planner(service: CommitmentService) -> DayPlanService:
    """DayPlanService on the test DB with the one-meeting calendar."""
    return DayPlanService(service, CalendarService(_OneMeetingProvider()))


def _plan_json(*blocks: dict, reply: str = "Here's your day. Lock it in?") -> str:
    return json.dumps({"blocks": list(blocks), "reply": reply})


def _task(text: str, start: str, minutes: int = 30, **extra: object) -> dict:
    return {"text": text, "start": start, "duration_minutes": minutes, "kind": "task", **extra}


def _propose(planner: DayPlanService, llm_output: str, **kwargs: object):
    """Run propose() with the LLM mocked; returns (reply, blocks, mock)."""
    args = {"message": "plan my day", "history": [], "current_plan": None, "now_local": NOW}
    args.update(kwargs)
    with patch(LLM_PATCH, return_value=llm_output) as llm:
        reply, blocks = planner.propose(UID, **args)
    return reply, blocks, llm


# ---------------------------------------------------------------------------
# propose
# ---------------------------------------------------------------------------


def test_propose_merges_fixed_events_with_proposed_blocks(planner: DayPlanService) -> None:
    """Tasks and breaks come back around the real meeting, sorted by start."""
    output = _plan_json(
        _task("Write the report", "08:05", 90, focus=True, reminder_phrase="You said you'd..."),
        {"text": "Break", "start": "09:35", "duration_minutes": 10, "kind": "break"},
        _task("Answer emails", "11:00", 30),
    )
    reply, blocks, llm = _propose(planner, output)

    assert reply == "Here's your day. Lock it in?"
    assert [(b.text, b.kind) for b in blocks] == [
        ("Write the report", "task"),
        ("Break", "break"),
        ("Standup", "fixed"),
        ("Answer emails", "task"),
    ]
    assert blocks[0].start == _at(8, 5)
    assert blocks[0].focus is True
    assert blocks[0].reminder_phrase == "You said you'd..."
    assert blocks[2].duration_minutes == 30
    assert llm.call_args.kwargs["max_tokens"] == settings.day_plan_max_tokens


def test_all_day_events_are_not_fixed_blocks(planner: DayPlanService) -> None:
    """An all-day event doesn't occupy a time slot."""
    _, blocks, _ = _propose(planner, _plan_json())
    assert [b.text for b in blocks] == ["Standup"]


def test_blocks_in_the_past_or_on_another_day_are_dropped(planner: DayPlanService) -> None:
    """Nothing is ever scheduled before the earliest start or off today."""
    output = _plan_json(
        _task("Too early", "07:30"),
        _task("Tomorrow", f"{(DAY + timedelta(days=1)).isoformat()}T09:00:00"),
        _task("Today as ISO", f"{DAY.isoformat()}T13:00:00"),
        _task("Fine", "14:00"),
    )
    _, blocks, _ = _propose(planner, output)

    tasks = [b.text for b in blocks if b.kind == "task"]
    assert tasks == ["Fine"]


def test_unusable_drafts_are_dropped(planner: DayPlanService) -> None:
    """No text, no length, a bad time, or an unknown kind: dropped."""
    output = _plan_json(
        _task("", "12:00"),
        {"text": "No length", "start": "12:00", "kind": "task"},
        _task("Bad time", "noonish"),
        {"text": "Odd kind", "start": "16:00", "duration_minutes": 30, "kind": "errand"},
        {"text": "Kept", "start": "17:00", "duration_minutes": 30},
    )
    _, blocks, _ = _propose(planner, output)

    assert [b.text for b in blocks if b.kind != "fixed"] == ["Kept"]
    assert [b.text for b in blocks if b.kind == "fixed"] == ["Standup"]


def test_stated_fixed_blocks_are_kept_as_fixed_only(planner: DayPlanService) -> None:
    """
    A time the user said they're taken comes back as a fixed block: never
    linked, guarded or given a recall line. One repeating a real calendar
    item, or already over, is dropped.
    """
    output = _plan_json(
        {
            "text": "Work shift",
            "start": "06:00",
            "duration_minutes": 120,
            "kind": "fixed",
            "item_kind": "event",
            "focus": True,
            "reminder_phrase": "x",
        },
        {"text": "Standup again", "start": "10:00", "duration_minutes": 30, "kind": "fixed"},
        {"text": "Breakfast out", "start": "06:00", "duration_minutes": 60, "kind": "fixed"},
    )
    _, blocks, _ = _propose(planner, output, now_local=_at(7, 30))

    fixed = [(b.text, b.item_kind, b.stated) for b in blocks if b.kind == "fixed"]
    assert fixed == [("Work shift", CommitmentKind.EVENT, True), ("Standup", None, False)]
    shift = blocks[0]
    assert shift.start == _at(6) and not shift.focus and shift.reminder_phrase is None


def test_break_blocks_are_never_guarded_or_linked(planner: DayPlanService) -> None:
    """A break carries no focus, commitment or reminder line."""
    output = _plan_json(
        {
            "text": "Lunch",
            "start": "12:00",
            "duration_minutes": 45,
            "kind": "break",
            "focus": True,
            "reminder_phrase": "Eat!",
        }
    )
    _, blocks, _ = _propose(planner, output)
    lunch = next(b for b in blocks if b.text == "Lunch")
    assert (lunch.focus, lunch.commitment_id, lunch.reminder_phrase) == (False, None, None)


def test_commitment_id_only_links_unscheduled_commitments(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """A block may schedule an existing untimed one-off, once; other ids are dropped."""
    todo = service.create(UID, CommitmentCreate(text="Renew passport"))
    daily = service.create(UID, CommitmentCreate(text="Stretch", recurrence=Recurrence.DAILY))
    output = _plan_json(
        _task("Renew passport", "11:00", commitment_id=str(todo.id)),
        _task("Renew passport again", "12:00", commitment_id=str(todo.id)),
        _task("Stretch", "13:00", commitment_id=str(daily.id)),
        _task("Made up", "14:00", commitment_id="not-a-uuid"),
    )
    _, blocks, llm = _propose(planner, output)

    linked = {b.text: b.commitment_id for b in blocks if b.kind == "task"}
    assert linked == {
        "Renew passport": todo.id,
        "Renew passport again": None,
        "Stretch": None,
        "Made up": None,
    }
    prompt = llm.call_args.kwargs["user_prompt"]
    assert f'id={todo.id} "Renew passport"' in prompt
    assert "Stretch" not in prompt.split("Unscheduled commitments")[1].split("Current")[0]


def test_timed_commitments_today_are_fixed_unless_over(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """Today's open timed commitments show as fixed; ones already over don't."""
    later = service.create(
        UID, CommitmentCreate(text="Dentist", due_at=_at(15), duration_minutes=60)
    )
    service.create(UID, CommitmentCreate(text="Over", due_at=_at(7), duration_minutes=30))
    _, blocks, llm = _propose(planner, _plan_json())

    fixed = [(b.text, b.commitment_id) for b in blocks if b.kind == "fixed"]
    assert fixed == [("Standup", None), ("Dentist", later.id)]
    assert "15:00-16:00 Dentist" in llm.call_args.kwargs["user_prompt"]


def test_adjusting_sends_the_current_plan_and_history(planner: DayPlanService) -> None:
    """A re-plan sees the proposal being changed and the conversation."""
    current = [
        PlanBlock(text="Gym", start=_at(9), duration_minutes=60, kind="task"),
        PlanBlock(text="Break", start=_at(11), duration_minutes=15, kind="break"),
        PlanBlock(text="Standup", start=_at(10), duration_minutes=30, kind="fixed"),
    ]
    history = [ChatTurn(role="user", content="plan my day: gym")]
    _, _, llm = _propose(
        planner,
        _plan_json(_task("Gym", "18:00", 60)),
        message="move gym to the evening",
        history=history,
        current_plan=current,
    )

    prompt = llm.call_args.kwargs["user_prompt"]
    current_section = prompt.split("Current proposed plan")[1].split("Recent conversation")[0]
    assert "09:00-10:00 Gym" in current_section
    assert "11:00-11:15 Break [break]" in current_section
    assert "10:00-10:30 Standup [fixed]" in current_section
    assert "User: plan my day: gym" in prompt
    assert 'User just said: "move gym to the evening"' in prompt


def test_prompt_states_earliest_start_rounded_up(planner: DayPlanService) -> None:
    """The planner is told the earliest start, now rounded up to 5 minutes."""
    _, _, llm = _propose(planner, _plan_json(), now_local=_at(8, 1))
    assert "Earliest start: 08:05" in llm.call_args.kwargs["user_prompt"]


@pytest.mark.parametrize(
    ("now", "expected"),
    [
        (datetime(2030, 1, 1, 8, 0, tzinfo=TZ), datetime(2030, 1, 1, 8, 0, tzinfo=TZ)),
        (datetime(2030, 1, 1, 8, 0, 30, tzinfo=TZ), datetime(2030, 1, 1, 8, 5, tzinfo=TZ)),
        (datetime(2030, 1, 1, 8, 57, tzinfo=TZ), datetime(2030, 1, 1, 9, 0, tzinfo=TZ)),
    ],
)
def test_earliest_start(now: datetime, expected: datetime) -> None:
    assert DayPlanService.earliest_start(now) == expected


def test_llm_unavailable_raises(planner: DayPlanService) -> None:
    with patch(LLM_PATCH, return_value=None), pytest.raises(DayPlanError):
        planner.propose(UID, "plan my day", [], None, NOW)


@pytest.mark.parametrize("raw", ["not json", "[1, 2]", '{"blocks": []}'])
def test_unusable_llm_output_raises(planner: DayPlanService, raw: str) -> None:
    """Non-JSON, the wrong shape, or a missing reply are all errors."""
    with patch(LLM_PATCH, return_value=raw), pytest.raises(DayPlanError):
        planner.propose(UID, "plan my day", [], None, NOW)


def test_fenced_llm_output_is_accepted(planner: DayPlanService) -> None:
    reply, _, _ = _propose(planner, "```json\n" + _plan_json(reply="Fenced") + "\n```")
    assert reply == "Fenced"


def test_works_without_a_calendar(service: CommitmentService) -> None:
    """No calendar wired: the plan just has no meetings in it."""
    planner = DayPlanService(service)
    _, blocks, _ = _propose(planner, _plan_json(_task("Read", "09:00")))
    assert [b.text for b in blocks] == ["Read"]


# ---------------------------------------------------------------------------
# lock_in
# ---------------------------------------------------------------------------


def test_lock_in_creates_task_blocks_only(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """Tasks become timed commitments with their reminder; breaks and fixed don't."""
    blocks = [
        PlanBlock(
            text="Write",
            start=_at(9),
            duration_minutes=90,
            focus=True,
            reminder_phrase="You said you'd write at 9 — starting?",
        ),
        PlanBlock(text="Break", start=_at(10, 30), duration_minutes=15, kind="break"),
        PlanBlock(text="Standup", start=_at(11), duration_minutes=30, kind="fixed"),
        PlanBlock(text="Gym", start=_at(18), duration_minutes=60),
    ]
    result = planner.lock_in(UID, blocks, TZ)

    assert [c.text for c in result.created] == ["Write", "Gym"]
    write = result.created[0]
    assert (write.due_at, write.duration_minutes, write.focus) == (_at(9), 90, True)
    assert write.reminder_lead_minutes == 0
    assert write.reminder_phrase == "You said you'd write at 9 — starting?"
    assert result.scheduled == [] and result.skipped == 0
    assert result.reply == (
        f"Locked in. 2 blocks on your schedule, starting with Write {DAY:%A} at 9 AM."
    )
    assert [c.kind for c in result.created] == [CommitmentKind.FOCUS, CommitmentKind.TODO]
    assert sorted(c.text for c in service.list(UID)) == ["Gym", "Write"]


def test_lock_in_saves_stated_fixed_blocks_but_not_calendar_or_commitment_ones(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """
    Proposed then locked in: the shift the user stated is saved as an event
    and the class as the meeting the planner called it; the calendar
    standup and the dentist already on record are not saved again.
    """
    dentist = service.create(
        UID, CommitmentCreate(text="Dentist", due_at=_at(15), duration_minutes=60)
    )
    output = _plan_json(
        {"text": "Work shift", "start": "06:00", "end": "09:00", "kind": "fixed"},
        {
            "text": "Class",
            "start": "12:00",
            "end": "13:00",
            "kind": "fixed",
            "item_kind": "meeting",
        },
        _task("Gym", "18:00", 60),
    )
    _, blocks, _ = _propose(planner, output, now_local=_at(5))

    result = planner.lock_in(UID, blocks, TZ)

    created = [(c.text, c.kind, c.due_at, c.duration_minutes) for c in result.created]
    assert created == [
        ("Work shift", CommitmentKind.EVENT, _at(6), 180),
        ("Class", CommitmentKind.MEETING, _at(12), 60),
        ("Gym", CommitmentKind.TODO, _at(18), 60),
    ]
    assert result.scheduled == [] and result.skipped == 0
    assert sorted(c.text for c in service.list(UID)) == ["Class", "Dentist", "Gym", "Work shift"]
    assert service.get(UID, dentist.id).due_at == _at(15)


def test_lock_in_never_saves_unstated_fixed_blocks(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """A calendar event (no id, not stated) and a commitment's block (has an id) stay unsaved."""
    dentist = service.create(
        UID, CommitmentCreate(text="Dentist", due_at=_at(15), duration_minutes=60)
    )
    blocks = [
        PlanBlock(text="Standup", start=_at(10), duration_minutes=30, kind="fixed"),
        PlanBlock(
            text="Dentist",
            start=_at(15),
            duration_minutes=60,
            kind="fixed",
            commitment_id=dentist.id,
            stated=True,
        ),
    ]

    result = planner.lock_in(UID, blocks, TZ)

    assert (result.created, result.scheduled, result.skipped) == ([], [], 0)
    assert [c.id for c in service.list(UID)] == [dentist.id]


def test_lock_in_skips_blocks_already_over_and_clips_a_running_one(
    planner: DayPlanService,
) -> None:
    """Never saved in the past: an ended block is skipped, a running one starts now."""
    now = datetime.now(UTC)
    blocks = [
        PlanBlock(text="Over", start=now - timedelta(hours=2), duration_minutes=60),
        PlanBlock(text="Running", start=now - timedelta(minutes=30), duration_minutes=90),
    ]
    result = planner.lock_in(UID, blocks, TZ)

    assert result.skipped == 1
    [running] = result.created
    assert running.due_at is not None
    assert abs((running.due_at - now).total_seconds()) < 120
    assert 58 <= (running.duration_minutes or 0) <= 60


def test_lock_in_schedules_an_existing_unscheduled_commitment(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """A linked block gives the existing todo a time instead of duplicating it."""
    todo = service.create(UID, CommitmentCreate(text="Renew passport"))
    block = PlanBlock(
        text="Renew passport", start=_at(11), duration_minutes=30, commitment_id=todo.id
    )

    result = planner.lock_in(UID, [block], TZ)

    assert result.created == []
    [scheduled] = result.scheduled
    assert (scheduled.id, scheduled.due_at, scheduled.duration_minutes) == (todo.id, _at(11), 30)
    assert len(service.list(UID)) == 1


def test_lock_in_gives_a_scheduled_todo_the_blocks_recall_line(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """The todo's old phrase is replaced by the planned block's recall line."""
    todo = service.create(
        UID, CommitmentCreate(text="Renew passport", reminder_phrase="Passport today?")
    )
    block = PlanBlock(
        text="Renew passport",
        start=_at(11),
        duration_minutes=30,
        commitment_id=todo.id,
        reminder_phrase="You said you'd renew your passport at 11 — on it?",
    )

    planner.lock_in(UID, [block], TZ)

    assert service.get(UID, todo.id).reminder_phrase == (
        "You said you'd renew your passport at 11 — on it?"
    )


def test_locking_in_the_same_plan_twice_saves_each_block_once(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """A retry after a lost response finds the blocks already saved and adds nothing."""
    todo = service.create(UID, CommitmentCreate(text="Renew passport"))
    blocks = [
        PlanBlock(text="Write", start=_at(9), duration_minutes=60),
        PlanBlock(text="Gym", start=_at(18), duration_minutes=60),
        PlanBlock(text="Renew passport", start=_at(11), duration_minutes=30, commitment_id=todo.id),
    ]

    first = planner.lock_in(UID, blocks, TZ)
    second = planner.lock_in(UID, blocks, TZ)

    assert (len(first.created), len(first.scheduled)) == (2, 1)
    assert (second.created, second.scheduled, second.skipped) == ([], [], 3)
    assert sorted(c.text for c in service.list(UID)) == ["Gym", "Renew passport", "Write"]


def test_retrying_a_running_block_minutes_later_saves_it_once(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """A block clipped to now on the first lock-in still matches a retry in a later minute."""
    now = datetime.now(UTC)
    blocks = [PlanBlock(text="Write", start=now - timedelta(minutes=30), duration_minutes=90)]
    planner.lock_in(UID, blocks, TZ)

    class _FiveMinutesLater(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.now(tz) + timedelta(minutes=5)

    with patch("app.services.day_plan_service.datetime", _FiveMinutesLater):
        retry = planner.lock_in(UID, blocks, TZ)

    assert (retry.created, retry.skipped) == ([], 1)
    assert [c.text for c in service.list(UID)] == ["Write"]


def test_lock_in_keeps_a_same_named_block_at_another_time(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """Only the same text at the same start counts as already saved."""
    service.create(UID, CommitmentCreate(text="Gym", due_at=_at(7), duration_minutes=60))

    result = planner.lock_in(UID, [PlanBlock(text="Gym", start=_at(18), duration_minutes=60)], TZ)

    assert [c.due_at for c in result.created] == [_at(18)]


def test_lock_in_failing_partway_saves_no_blocks(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """An error on a later block rolls back the blocks saved before it."""
    blocks = [
        PlanBlock(text="Write", start=_at(9), duration_minutes=60),
        PlanBlock(text="Read", start=_at(10), duration_minutes=30),
        PlanBlock(text="Gym", start=_at(18), duration_minutes=60),
    ]
    real_create = service.create
    calls = 0

    def create_then_fail(user_id, payload):
        nonlocal calls
        calls += 1
        if calls == 3:
            raise RuntimeError("database went away")
        return real_create(user_id, payload)

    with patch.object(service, "create", side_effect=create_then_fail):
        with pytest.raises(RuntimeError):
            planner.lock_in(UID, blocks, TZ)

    assert calls == 3
    assert service.list(UID) == []


def test_lock_in_skips_a_linked_commitment_that_got_a_time_meanwhile(
    planner: DayPlanService, service: CommitmentService
) -> None:
    """If the todo was scheduled since the proposal, nothing is overwritten or duplicated."""
    todo = service.create(UID, CommitmentCreate(text="Renew passport", due_at=_at(16)))
    block = PlanBlock(
        text="Renew passport", start=_at(11), duration_minutes=30, commitment_id=todo.id
    )

    result = planner.lock_in(UID, [block], TZ)

    assert (result.created, result.scheduled, result.skipped) == ([], [], 1)
    assert service.get(UID, todo.id).due_at == _at(16)
    assert result.reply.startswith("Nothing new to lock in")


def test_lock_in_ignores_another_users_commitment(
    planner: DayPlanService, service: CommitmentService, db_connection: Connection
) -> None:
    """A commitment_id owned by someone else is skipped, never touched."""
    other = pg.insert_user(db_connection)
    theirs = service.create(other, CommitmentCreate(text="Their todo"))
    block = PlanBlock(text="Hijack", start=_at(11), duration_minutes=30, commitment_id=theirs.id)

    result = planner.lock_in(UID, [block], TZ)

    assert result.skipped == 1
    assert service.get(other, theirs.id).due_at is None


def test_spoken_time() -> None:
    assert spoken_time(_at(9), TZ) == "9 AM"
    assert spoken_time(_at(14, 30), TZ) == "2:30 PM"
    assert spoken_time(_at(14, 30), ZoneInfo("America/Toronto")) in ("9:30 AM", "10:30 AM")


def test_a_stated_end_sets_the_length_and_reads_like_people_say_it(
    planner: DayPlanService,
) -> None:
    """'6am to 1:40' ends at 13:40: an end at or before the start is 12 hours on."""
    output = _plan_json(
        {
            "text": "Shift",
            "start": "06:00",
            "end": "1:40",
            "duration_minutes": 100,
            "kind": "fixed",
        },
        {"text": "Read", "start": "14:00", "end": "14:45", "kind": "task"},
        {"text": "Bad end", "start": "15:00", "end": "late", "duration_minutes": 20},
    )
    _, blocks, _ = _propose(planner, output, now_local=_at(5))

    lengths = {b.text: b.duration_minutes for b in blocks}
    assert lengths["Shift"] == 460
    assert lengths["Read"] == 45
    assert lengths["Bad end"] == 20  # an unreadable end falls back to the length


@pytest.mark.parametrize(
    ("start", "end", "minutes"),
    [
        ("06:00", "13:40", 460),
        ("06:00", "1:40", 460),
        ("23:00", "1:00", 120),
        ("09:00", "9:00", 720),
    ],
)
def test_minutes_until(start: str, end: str, minutes: int) -> None:
    hour, minute = (int(p) for p in start.split(":"))
    assert DayPlanService._minutes_until(_at(hour, minute), end) == minutes
