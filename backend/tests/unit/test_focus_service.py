"""
test_focus_service.py — Unit tests for FocusService and FocusRepository (ADR-0029).

Real Postgres test DB (migrations applied), pinned clock so "today" is fixed.
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest

from app.database import Connection
from app.models.commitment import CommitmentResponse
from app.models.focus import (
    DistractionKind,
    DistractionTargetCreate,
    FocusEventCreate,
    FocusOutcome,
)
from app.models.user import UserResponse
from app.repositories.commitment_repository import CommitmentRepository
from app.repositories.focus_repository import DuplicateTargetError, FocusRepository
from app.repositories.user_repository import UserRepository
from app.services.focus_service import FocusService, FutureEventError, TargetLimitError

TORONTO = ZoneInfo("America/Toronto")
NOW = datetime(2026, 11, 30, 15, 0, tzinfo=UTC)  # 10:00 in Toronto


class FakeClock:
    """Stand-in for `datetime` whose now() returns a settable instant."""

    current: datetime = NOW

    @classmethod
    def now(cls, tz: ZoneInfo | None = None) -> datetime:
        return cls.current.astimezone(tz) if tz else cls.current


@pytest.fixture
def clock() -> type[FakeClock]:
    FakeClock.current = NOW
    return FakeClock


@pytest.fixture
def commitments(db_connection: Connection) -> CommitmentRepository:
    return CommitmentRepository(db_connection)


@pytest.fixture
def focus_repo(db_connection: Connection) -> FocusRepository:
    return FocusRepository(db_connection)


@pytest.fixture
def focus(
    focus_repo: FocusRepository, commitments: CommitmentRepository, clock: type[FakeClock]
) -> FocusService:
    return FocusService(focus_repo, commitments, clock=clock)


@pytest.fixture
def other_user(db_connection: Connection) -> UserResponse:
    return UserRepository(db_connection).create(
        google_id="g-other", email="other@example.com", name="Other", picture=None
    )


def _block(
    repo: CommitmentRepository, user: UserResponse, start: datetime, focus: bool = True
) -> CommitmentResponse:
    return repo.create(user.id, "Deep work", start, duration_minutes=90, focus=focus)


def _web(value: str) -> DistractionTargetCreate:
    return DistractionTargetCreate(kind=DistractionKind.WEB_DOMAIN, value=value)


# ---------------------------------------------------------------------------
# Targets
# ---------------------------------------------------------------------------


def test_add_and_list_targets(focus: FocusService, test_user: UserResponse) -> None:
    focus.add_target(test_user.id, _web("youtube.com"))
    focus.add_target(
        test_user.id,
        DistractionTargetCreate(
            kind=DistractionKind.ANDROID_PACKAGE, value="com.instagram.android"
        ),
    )
    listed = focus.list_targets(test_user.id)
    assert [(t.kind, t.value) for t in listed] == [
        (DistractionKind.ANDROID_PACKAGE, "com.instagram.android"),
        (DistractionKind.WEB_DOMAIN, "youtube.com"),
    ]


def test_duplicate_target_after_normalization_rejected(
    focus: FocusService, test_user: UserResponse
) -> None:
    focus.add_target(test_user.id, _web("youtube.com"))
    with pytest.raises(DuplicateTargetError):
        focus.add_target(test_user.id, _web("WWW.YouTube.com"))
    assert len(focus.list_targets(test_user.id)) == 1


def test_same_value_different_kind_allowed(focus: FocusService, test_user: UserResponse) -> None:
    focus.add_target(test_user.id, _web("reddit.com"))
    focus.add_target(
        test_user.id,
        DistractionTargetCreate(kind=DistractionKind.ANDROID_PACKAGE, value="reddit.com"),
    )
    assert len(focus.list_targets(test_user.id)) == 2


def test_target_cap(
    focus: FocusService, test_user: UserResponse, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("app.services.focus_service.settings.focus_max_targets", 2)
    focus.add_target(test_user.id, _web("a.com"))
    focus.add_target(test_user.id, _web("b.com"))
    with pytest.raises(TargetLimitError):
        focus.add_target(test_user.id, _web("c.com"))


def test_targets_are_user_scoped(
    focus: FocusService, test_user: UserResponse, other_user: UserResponse
) -> None:
    mine = focus.add_target(test_user.id, _web("youtube.com"))
    focus.add_target(other_user.id, _web("youtube.com"))  # not a duplicate across users
    assert focus.delete_target(other_user.id, mine.id) is False
    assert [t.id for t in focus.list_targets(test_user.id)] == [mine.id]
    assert focus.delete_target(test_user.id, mine.id) is True
    assert focus.list_targets(test_user.id) == []
    assert focus.delete_target(test_user.id, mine.id) is False


# ---------------------------------------------------------------------------
# Today
# ---------------------------------------------------------------------------


def test_today_returns_guarded_blocks_and_targets(
    focus: FocusService, commitments: CommitmentRepository, test_user: UserResponse
) -> None:
    guarded = _block(commitments, test_user, datetime(2026, 11, 30, 14, 0, tzinfo=UTC))
    _block(commitments, test_user, datetime(2026, 11, 30, 18, 0, tzinfo=UTC), focus=False)
    _block(commitments, test_user, datetime(2026, 12, 1, 14, 0, tzinfo=UTC))  # tomorrow
    focus.add_target(test_user.id, _web("youtube.com"))

    plan = focus.today(test_user.id, TORONTO)

    assert plan.day == date(2026, 11, 30)
    assert plan.timezone == "America/Toronto"
    assert plan.generated_at == NOW
    assert [b.id for b in plan.blocks] == [guarded.id]
    assert plan.blocks[0].end - plan.blocks[0].start == timedelta(minutes=90)
    assert [t.value for t in plan.targets] == ["youtube.com"]


def test_today_uses_the_users_local_date(
    focus: FocusService,
    commitments: CommitmentRepository,
    test_user: UserResponse,
    clock: type[FakeClock],
) -> None:
    # 03:00 UTC Dec 1 is still Nov 30 (22:00) in Toronto. The block runs
    # 22:00-23:30 UTC Nov 30: today in Toronto, yesterday in UTC.
    clock.current = datetime(2026, 12, 1, 3, 0, tzinfo=UTC)
    block = _block(commitments, test_user, datetime(2026, 11, 30, 22, 0, tzinfo=UTC))
    assert focus.today(test_user.id, TORONTO).day == date(2026, 11, 30)
    assert [b.id for b in focus.today(test_user.id, TORONTO).blocks] == [block.id]
    assert focus.today(test_user.id, ZoneInfo("UTC")).blocks == []


def test_today_is_user_scoped(
    focus: FocusService,
    commitments: CommitmentRepository,
    test_user: UserResponse,
    other_user: UserResponse,
) -> None:
    _block(commitments, other_user, datetime(2026, 11, 30, 14, 0, tzinfo=UTC))
    focus.add_target(other_user.id, _web("youtube.com"))
    plan = focus.today(test_user.id, TORONTO)
    assert plan.blocks == [] and plan.targets == []


# ---------------------------------------------------------------------------
# Events
# ---------------------------------------------------------------------------


def _event(
    block_id: UUID, outcome: FocusOutcome = FocusOutcome.WENT_BACK, at: datetime = NOW
) -> FocusEventCreate:
    return FocusEventCreate(block_id=block_id, outcome=outcome, occurred_at=at)


def test_record_event(
    focus: FocusService,
    focus_repo: FocusRepository,
    commitments: CommitmentRepository,
    test_user: UserResponse,
) -> None:
    block = _block(commitments, test_user, NOW)
    event = focus.record_event(test_user.id, _event(block.id, FocusOutcome.SNOOZED))
    assert event is not None
    assert event.block_id == block.id
    assert event.outcome is FocusOutcome.SNOOZED
    assert event.occurred_at == NOW
    assert focus_repo.list_events(test_user.id, block.id) == [event]


def test_record_event_naive_time_is_utc(
    focus: FocusService, commitments: CommitmentRepository, test_user: UserResponse
) -> None:
    block = _block(commitments, test_user, NOW)
    event = focus.record_event(test_user.id, _event(block.id, at=datetime(2026, 11, 30, 14, 0)))
    assert event is not None
    assert event.occurred_at == datetime(2026, 11, 30, 14, 0, tzinfo=UTC)


def test_record_event_for_someone_elses_block_returns_none(
    focus: FocusService,
    commitments: CommitmentRepository,
    test_user: UserResponse,
    other_user: UserResponse,
) -> None:
    theirs = _block(commitments, other_user, NOW)
    assert focus.record_event(test_user.id, _event(theirs.id)) is None
    assert focus.record_event(test_user.id, _event(uuid4())) is None


def test_record_event_rejects_future_beyond_skew(
    focus: FocusService, commitments: CommitmentRepository, test_user: UserResponse
) -> None:
    block = _block(commitments, test_user, NOW)
    assert focus.record_event(test_user.id, _event(block.id, at=NOW + timedelta(minutes=5)))
    with pytest.raises(FutureEventError):
        focus.record_event(test_user.id, _event(block.id, at=NOW + timedelta(minutes=11)))


def test_deleting_a_block_deletes_its_events(
    focus: FocusService,
    focus_repo: FocusRepository,
    commitments: CommitmentRepository,
    test_user: UserResponse,
) -> None:
    block = _block(commitments, test_user, NOW)
    focus.record_event(test_user.id, _event(block.id))
    assert commitments.delete(test_user.id, block.id)
    assert focus_repo.list_events(test_user.id, block.id) == []
