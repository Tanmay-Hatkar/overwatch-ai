"""
test_usage_service.py — Unit tests for UsageService, UsageRepository and the
event model's privacy rules (ADR-0036).

Real Postgres test DB (migrations applied), pinned clock.
"""

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import psycopg
import pytest

from app.config import settings
from app.database import Connection
from app.models.usage import UsageBatchIn
from app.models.user import UserResponse
from app.repositories.usage_repository import UsageRepository
from app.repositories.user_repository import UserRepository
from app.services.usage_service import DateRangeError, UsageService

NOW = datetime(2026, 12, 16, 15, 0, tzinfo=UTC)  # 10:00 in Toronto
TORONTO = ZoneInfo("America/Toronto")


class FakeClock:
    """Stand-in for `datetime` whose now() returns NOW."""

    @classmethod
    def now(cls, tz: ZoneInfo | None = None) -> datetime:
        return NOW.astimezone(tz) if tz else NOW


@pytest.fixture
def usage(db_connection: Connection) -> UsageService:
    return UsageService(UsageRepository(db_connection), clock=FakeClock)


@pytest.fixture(autouse=True)
def owner_is_test_user(monkeypatch: pytest.MonkeyPatch) -> None:
    """Only the owner (USAGE_REPORT_EMAIL) is logged; make that test_user."""
    monkeypatch.setattr(settings, "usage_report_email", "test@example.com")


@pytest.fixture
def other_user(db_connection: Connection) -> UserResponse:
    return UserRepository(db_connection).create(
        google_id="g-other", email="other@example.com", name="Other", picture=None
    )


def event(event_id: str, type_: str = "app_opened", at: datetime = NOW, **props: object) -> dict:
    return {"id": event_id, "type": type_, "occurred_at": at.isoformat(), "properties": props}


def batch(*events: dict) -> UsageBatchIn:
    return UsageBatchIn(events=list(events))


def test_ingest_stores_and_is_idempotent(usage: UsageService, test_user: UserResponse) -> None:
    first = usage.ingest(test_user, batch(event("evt-00001"), event("evt-00002")))
    assert (first.accepted, first.duplicates, first.rejected, first.enabled) == (2, 0, 0, True)
    again = usage.ingest(test_user, batch(event("evt-00002"), event("evt-00003")))
    assert (again.accepted, again.duplicates) == (1, 1)
    day = usage.events(test_user.id, date(2026, 12, 16), date(2026, 12, 16), TORONTO)
    assert [e.id for e in day.events] == ["evt-00001", "evt-00002", "evt-00003"]


@pytest.mark.parametrize(
    "bad",
    [
        event("short"),  # id too short
        event("evt-00009", "made_up_type"),
        event("evt-00009", "chat_message_sent", text="call mom at 5"),
        event("evt-00009", "plan_created", title="Write report"),
        event("evt-00009", "chat_message_sent", message="hello"),  # detail key on non-error
        event("evt-00009", "screen_viewed", screen="x" * 500),
        event("evt-00009", "screen_viewed", Screen="Today"),  # not snake_case
        event("evt-00009", at=NOW + timedelta(hours=1)),  # future
        event("evt-00009", at=NOW - timedelta(days=40)),  # too old
        {"id": "evt-00009", "type": "app_opened"},  # no timestamp
        {**event("evt-00009"), "user_id": "someone-else"},  # extra field
        {**event("evt-00009"), "properties": {"nested": {"a": 1}}},
    ],
)
def test_bad_events_are_rejected_without_sinking_the_batch(
    usage: UsageService, test_user: UserResponse, bad: dict
) -> None:
    result = usage.ingest(test_user, batch(bad, event("evt-00010")))
    assert (result.accepted, result.rejected) == (1, 1)


def test_error_events_may_carry_long_detail(usage: UsageService, test_user: UserResponse) -> None:
    stack = "at render (Today.js:10)\n" * 100
    result = usage.ingest(
        test_user,
        batch(event("evt-00011", "client_error", message="TypeError: x", stack=stack[:3000])),
    )
    assert result.accepted == 1
    too_long = usage.ingest(test_user, batch(event("evt-00012", "client_error", stack="x" * 5000)))
    assert too_long.rejected == 1


def test_naive_timestamp_is_utc(usage: UsageService, test_user: UserResponse) -> None:
    naive = {"id": "evt-00013", "type": "app_opened", "occurred_at": "2026-12-16T14:00:00"}
    assert usage.ingest(test_user, batch(naive)).accepted == 1
    stored = usage.events(test_user.id, date(2026, 12, 16), date(2026, 12, 16), ZoneInfo("UTC"))
    assert stored.events[0].occurred_at == datetime(2026, 12, 16, 14, 0, tzinfo=UTC)


def test_switched_off_stores_nothing(
    usage: UsageService, test_user: UserResponse, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "usage_log_enabled", False)
    result = usage.ingest(test_user, batch(event("evt-00014")))
    assert (result.accepted, result.enabled) == (0, False)
    assert usage.settings(test_user).enabled is False
    day = usage.events(test_user.id, date(2026, 12, 16), date(2026, 12, 16), TORONTO)
    assert day.count == 0


def test_only_the_owner_is_logged(
    usage: UsageService,
    test_user: UserResponse,
    other_user: UserResponse,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert usage.settings(test_user).enabled is True
    assert usage.settings(other_user).enabled is False
    refused = usage.ingest(other_user, batch(event("evt-00030")))
    assert (refused.accepted, refused.rejected, refused.enabled) == (0, 0, False)
    theirs = usage.events(other_user.id, date(2026, 12, 16), date(2026, 12, 16), TORONTO)
    assert theirs.count == 0
    assert usage.summary(other_user, date(2026, 12, 16), TORONTO).enabled is False

    monkeypatch.setattr(settings, "usage_report_email", "  ")
    assert usage.settings(test_user).enabled is False
    assert usage.ingest(test_user, batch(event("evt-00031"))).accepted == 0


def test_reads_are_scoped_to_one_user(
    usage: UsageService,
    test_user: UserResponse,
    other_user: UserResponse,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    usage.ingest(test_user, batch(event("evt-00015")))
    monkeypatch.setattr(settings, "usage_report_email", "other@example.com")
    usage.ingest(other_user, batch(event("evt-00015"), event("evt-00016", "screen_viewed")))
    mine = usage.events(test_user.id, date(2026, 12, 16), date(2026, 12, 16), TORONTO)
    assert [e.id for e in mine.events] == ["evt-00015"]
    assert usage.summary(test_user, date(2026, 12, 16), TORONTO).total_events == 1


def test_local_day_boundaries(usage: UsageService, test_user: UserResponse) -> None:
    # 04:30 UTC on the 16th is 23:30 on the 15th in Toronto.
    late_15th = datetime(2026, 12, 16, 4, 30, tzinfo=UTC)
    usage.ingest(test_user, batch(event("evt-00017", at=late_15th), event("evt-00018")))
    assert usage.summary(test_user, date(2026, 12, 15), TORONTO).total_events == 1
    assert usage.summary(test_user, None, TORONTO).date == date(2026, 12, 16)
    assert usage.summary(test_user, None, TORONTO).total_events == 1
    utc_day = usage.summary(test_user, date(2026, 12, 16), ZoneInfo("UTC"))
    assert utc_day.total_events == 2


def test_date_range_rules(usage: UsageService, test_user: UserResponse) -> None:
    with pytest.raises(DateRangeError):
        usage.events(test_user.id, date(2026, 12, 16), date(2026, 12, 15), TORONTO)
    with pytest.raises(DateRangeError):
        usage.events(test_user.id, date(2026, 10, 1), date(2026, 12, 15), TORONTO)


def test_read_cap_truncates(
    usage: UsageService, test_user: UserResponse, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "usage_query_max_events", 2)
    usage.ingest(test_user, batch(*(event(f"evt-0002{i}") for i in range(3))))
    day = usage.events(test_user.id, date(2026, 12, 16), date(2026, 12, 16), TORONTO)
    assert (day.count, day.truncated, len(day.events)) == (2, True, 2)


def test_repository_rolls_back_on_failure(test_user: UserResponse) -> None:
    class Broken:
        rolled_back = False

        def execute(self, *_args: object) -> None:
            raise psycopg.OperationalError("disk full")

        def rollback(self) -> None:
            Broken.rolled_back = True

    from app.models.usage import UsageEventIn

    repo = UsageRepository(Broken())  # type: ignore[arg-type]
    evt = UsageEventIn.model_validate(event("evt-00030"))
    with pytest.raises(psycopg.OperationalError):
        repo.insert_many(test_user.id, [evt])
    assert Broken.rolled_back


def test_inserting_no_events_touches_nothing(
    db_connection: Connection, test_user: UserResponse
) -> None:
    assert UsageRepository(db_connection).insert_many(test_user.id, []) == 0


def test_properties_are_queryable_jsonb(
    usage: UsageService, test_user: UserResponse, db_connection: Connection
) -> None:
    """The owner can filter the log in SQL by a property (ADR-0038)."""
    usage.ingest(test_user, batch(event("evt-00040")))
    row = db_connection.execute(
        "SELECT jsonb_typeof(properties) AS kind FROM usage_events WHERE client_event_id = %s",
        ("evt-00040",),
    ).fetchone()
    assert row["kind"] == "object"
