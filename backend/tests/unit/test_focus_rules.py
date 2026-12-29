"""
test_focus_rules.py — Table-driven tests for the pure focus rules (ADR-0029).

No database, no clock: every case is (inputs -> expected), so the
evaluator's behaviour is pinned for clients that port it to the device.
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest

from app.models.commitment import CommitmentResponse, CommitmentStatus, Recurrence
from app.models.focus import (
    DistractionKind,
    DistractionTargetCreate,
    DistractionTargetResponse,
    FocusTodayResponse,
    GuardedBlock,
    normalize_target_value,
)
from app.services.focus_rules import (
    active_block,
    day_window,
    guarded_blocks_for_day,
    is_distracting,
    target_matches,
)

TORONTO = ZoneInfo("America/Toronto")
DAY = date(2026, 11, 30)  # a Monday; Toronto is UTC-5
CREATED = datetime(2026, 11, 1, tzinfo=UTC)

WEB = DistractionKind.WEB_DOMAIN
APP = DistractionKind.ANDROID_PACKAGE


def _commitment(
    due_at: datetime | None,
    duration: int | None = 60,
    focus: bool = True,
    status: CommitmentStatus = CommitmentStatus.OPEN,
    recurrence: Recurrence = Recurrence.NONE,
    cid: UUID | None = None,
) -> CommitmentResponse:
    return CommitmentResponse(
        id=cid or uuid4(),
        text="Deep work",
        due_at=due_at,
        recurrence=recurrence,
        reminder_phrase="You said you'd do deep work now",
        duration_minutes=duration,
        focus=focus,
        status=status,
        created_at=CREATED,
        updated_at=CREATED,
    )


def _local(d: date, hour: int, minute: int = 0) -> datetime:
    return datetime(d.year, d.month, d.day, hour, minute, tzinfo=TORONTO)


def _target(kind: DistractionKind, value: str) -> DistractionTargetResponse:
    return DistractionTargetResponse(id=uuid4(), kind=kind, value=value, created_at=CREATED)


# ---------------------------------------------------------------------------
# guarded_blocks_for_day
# ---------------------------------------------------------------------------

YESTERDAY = DAY - timedelta(days=1)
TOMORROW = DAY + timedelta(days=1)


@pytest.mark.parametrize(
    ("case", "commitment", "expected_starts"),
    [
        ("one-off today", _commitment(_local(DAY, 9)), [_local(DAY, 9)]),
        ("one-off tomorrow", _commitment(_local(TOMORROW, 9)), []),
        ("one-off yesterday", _commitment(_local(YESTERDAY, 9)), []),
        (
            "one-off yesterday spilling past midnight",
            _commitment(_local(YESTERDAY, 23), duration=120),
            [_local(YESTERDAY, 23)],
        ),
        (
            "one-off yesterday ending exactly at midnight",
            _commitment(_local(YESTERDAY, 23), duration=60),
            [],
        ),
        ("focus off", _commitment(_local(DAY, 9), focus=False), []),
        ("no duration", _commitment(_local(DAY, 9), duration=None), []),
        ("no start", _commitment(None), []),
        ("done", _commitment(_local(DAY, 9), status=CommitmentStatus.DONE), []),
        ("abandoned", _commitment(_local(DAY, 9), status=CommitmentStatus.ABANDONED), []),
        (
            "daily from last week projects onto today",
            _commitment(_local(DAY - timedelta(days=6), 7, 30), recurrence=Recurrence.DAILY),
            [_local(DAY, 7, 30)],
        ),
        (
            "daily starting tomorrow",
            _commitment(_local(TOMORROW, 7), recurrence=Recurrence.DAILY),
            [],
        ),
        (
            "daily late block: yesterday's spill-over plus today's",
            _commitment(
                _local(DAY - timedelta(days=3), 23), duration=120, recurrence=Recurrence.DAILY
            ),
            [_local(YESTERDAY, 23), _local(DAY, 23)],
        ),
        (
            "weekly on today's weekday",
            _commitment(_local(DAY - timedelta(days=14), 10), recurrence=Recurrence.WEEKLY),
            [_local(DAY, 10)],
        ),
        (
            "weekly on another weekday",
            _commitment(_local(DAY - timedelta(days=12), 10), recurrence=Recurrence.WEEKLY),
            [],
        ),
        (
            "naive due_at is read as UTC",
            _commitment(datetime(2026, 11, 30, 15, 0)),  # 10:00 Toronto
            [_local(DAY, 10)],
        ),
    ],
)
def test_guarded_blocks_for_day(
    case: str, commitment: CommitmentResponse, expected_starts: list[datetime]
) -> None:
    blocks = guarded_blocks_for_day([commitment], DAY, TORONTO)
    assert [b.start for b in blocks] == expected_starts, case
    for block in blocks:
        assert block.id == commitment.id
        assert block.end - block.start == timedelta(minutes=commitment.duration_minutes or 0)
        assert block.reminder_phrase == commitment.reminder_phrase


def test_guarded_blocks_sorted_by_start() -> None:
    late = _commitment(_local(DAY, 15))
    early = _commitment(_local(DAY, 8))
    blocks = guarded_blocks_for_day([late, early], DAY, TORONTO)
    assert [b.id for b in blocks] == [early.id, late.id]


def test_daily_block_keeps_local_time_across_dst() -> None:
    # Created in summer (EDT, UTC-4) at 09:00 local; today is in EST (UTC-5).
    summer = _commitment(_local(date(2026, 7, 1), 9), recurrence=Recurrence.DAILY)
    [block] = guarded_blocks_for_day([summer], DAY, TORONTO)
    assert block.start.astimezone(TORONTO).hour == 9
    assert block.start == datetime(2026, 11, 30, 14, 0, tzinfo=UTC)


def test_day_window_is_local_midnight_to_midnight() -> None:
    start, end = day_window(DAY, TORONTO)
    assert start == datetime(2026, 11, 30, 5, 0, tzinfo=UTC)
    assert end == datetime(2026, 12, 1, 5, 0, tzinfo=UTC)


# ---------------------------------------------------------------------------
# active_block
# ---------------------------------------------------------------------------

BLOCK = GuardedBlock(
    id=uuid4(),
    text="Deep work",
    reminder_phrase=None,
    start=datetime(2026, 11, 30, 14, 0, tzinfo=UTC),
    end=datetime(2026, 11, 30, 15, 30, tzinfo=UTC),
)


@pytest.mark.parametrize(
    ("at", "running"),
    [
        (datetime(2026, 11, 30, 13, 59, 59, tzinfo=UTC), False),
        (datetime(2026, 11, 30, 14, 0, tzinfo=UTC), True),  # start is guarded
        (datetime(2026, 11, 30, 15, 29, 59, tzinfo=UTC), True),
        (datetime(2026, 11, 30, 15, 30, tzinfo=UTC), False),  # end is free
        (datetime(2026, 11, 30, 9, 30, tzinfo=TORONTO), True),  # other zone, same instant
        (datetime(2026, 11, 30, 14, 30), True),  # naive = UTC
    ],
)
def test_active_block_boundaries(at: datetime, running: bool) -> None:
    assert (active_block(at, [BLOCK]) is not None) is running


def test_active_block_prefers_earliest_start_when_overlapping() -> None:
    later = BLOCK.model_copy(update={"id": uuid4(), "start": BLOCK.start + timedelta(minutes=30)})
    at = BLOCK.start + timedelta(minutes=45)
    assert active_block(at, [later, BLOCK]) == BLOCK


# ---------------------------------------------------------------------------
# target_matches
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("kind", "observed", "target", "expected"),
    [
        (WEB, "youtube.com", _target(WEB, "youtube.com"), True),
        (WEB, "m.youtube.com", _target(WEB, "youtube.com"), True),
        (WEB, "WWW.YouTube.com.", _target(WEB, "youtube.com"), True),
        (WEB, "notyoutube.com", _target(WEB, "youtube.com"), False),
        (WEB, "youtube.com.evil.io", _target(WEB, "youtube.com"), False),
        (WEB, "youtube.com", _target(WEB, "m.youtube.com"), False),
        (WEB, "com.instagram.android", _target(APP, "com.instagram.android"), False),
        (APP, "com.instagram.android", _target(APP, "com.instagram.android"), True),
        (APP, "com.instagram.android.lite", _target(APP, "com.instagram.android"), False),
        (APP, "instagram.com", _target(WEB, "instagram.com"), False),
    ],
)
def test_target_matches(
    kind: DistractionKind, observed: str, target: DistractionTargetResponse, expected: bool
) -> None:
    assert target_matches(kind, observed, target) is expected


# ---------------------------------------------------------------------------
# is_distracting
# ---------------------------------------------------------------------------

PLAN = FocusTodayResponse(
    day=DAY,
    timezone="America/Toronto",
    generated_at=CREATED,
    blocks=[BLOCK],
    targets=[_target(WEB, "youtube.com"), _target(APP, "com.instagram.android")],
)
INSIDE = BLOCK.start + timedelta(minutes=10)
OUTSIDE = BLOCK.end + timedelta(minutes=10)


@pytest.mark.parametrize(
    ("kind", "observed", "at", "plan", "expected"),
    [
        (WEB, "www.youtube.com", INSIDE, PLAN, True),
        (APP, "com.instagram.android", INSIDE, PLAN, True),
        (WEB, "www.youtube.com", OUTSIDE, PLAN, False),
        (APP, "com.instagram.android", OUTSIDE, PLAN, False),
        (WEB, "docs.python.org", INSIDE, PLAN, False),
        (APP, "com.android.chrome", INSIDE, PLAN, False),
        (WEB, "youtube.com", INSIDE, PLAN.model_copy(update={"targets": []}), False),
        (WEB, "youtube.com", INSIDE, PLAN.model_copy(update={"blocks": []}), False),
    ],
)
def test_is_distracting(
    kind: DistractionKind,
    observed: str,
    at: datetime,
    plan: FocusTodayResponse,
    expected: bool,
) -> None:
    assert is_distracting(kind, observed, at, plan) is expected


def test_is_distracting_is_deterministic() -> None:
    answers = {is_distracting(WEB, "youtube.com", INSIDE, PLAN) for _ in range(50)}
    assert answers == {True}


# ---------------------------------------------------------------------------
# Target value validation (the "never a URL" rule)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("kind", "raw", "expected"),
    [
        (WEB, "YouTube.com", "youtube.com"),
        (WEB, " www.reddit.com. ", "reddit.com"),
        (WEB, "news.ycombinator.com", "news.ycombinator.com"),
        (WEB, "xn--80ak6aa92e.com", "xn--80ak6aa92e.com"),
        (APP, " com.instagram.android ", "com.instagram.android"),
        (APP, "com.Example_App.v2", "com.Example_App.v2"),
    ],
)
def test_normalize_accepts(kind: DistractionKind, raw: str, expected: str) -> None:
    assert normalize_target_value(kind, raw) == expected


@pytest.mark.parametrize(
    ("kind", "raw"),
    [
        (WEB, "https://youtube.com"),
        (WEB, "youtube.com/watch?v=abc"),
        (WEB, "youtube.com:443"),
        (WEB, "localhost"),
        (WEB, "-bad.com"),
        (WEB, "user@youtube.com"),
        (WEB, ""),
        (APP, "instagram"),
        (APP, "1com.app"),
        (APP, "com.app/Activity"),
        (APP, "com..app"),
    ],
)
def test_normalize_rejects(kind: DistractionKind, raw: str) -> None:
    with pytest.raises(ValueError):
        normalize_target_value(kind, raw)


def test_target_create_model_normalizes_and_forbids_extra_fields() -> None:
    assert DistractionTargetCreate(kind=WEB, value="WWW.Reddit.com").value == "reddit.com"
    with pytest.raises(ValueError):
        DistractionTargetCreate.model_validate(
            {"kind": "web_domain", "value": "reddit.com", "visited_url": "https://reddit.com/r/x"}
        )


def test_every_n_days_is_only_guarded_on_its_set_day() -> None:
    """The next one depends on when this one is done, so it isn't projected (ADR-0049)."""
    block = _commitment(_local(DAY, 10), recurrence=Recurrence.EVERY_N_DAYS)
    assert len(guarded_blocks_for_day([block], DAY, TORONTO)) == 1
    assert guarded_blocks_for_day([block], DAY + timedelta(days=1), TORONTO) == []
