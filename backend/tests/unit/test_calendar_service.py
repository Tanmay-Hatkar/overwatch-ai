"""
test_calendar_service.py — Unit tests for CalendarService.

Most tests use MockCalendarProvider. A few tests verify the safety net
(exceptions in the provider don't bubble up — they return empty lists).
"""

from datetime import UTC, date, datetime, timedelta
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

import pytest

from app.models.event import CalendarEvent
from app.providers.calendar_provider import CalendarProvider
from app.providers.mock_calendar_provider import MockCalendarProvider
from app.services.calendar_service import CalendarService


@pytest.fixture
def service() -> CalendarService:
    """CalendarService wired to the mock provider."""
    return CalendarService(MockCalendarProvider())


def _next_weekday(d: date) -> date:
    """Helper: skip forward to a weekday (Mon-Fri)."""
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d


# ---------------------------------------------------------------------------
# Happy paths
# ---------------------------------------------------------------------------


def test_is_available_when_provider_configured(service: CalendarService) -> None:
    """The mock provider is always configured."""
    assert service.is_available is True


def test_list_today_returns_events_on_weekday(service: CalendarService) -> None:
    """On a weekday, the mock provider produces a small set of events."""
    today = _next_weekday(date.today())
    events = service.list_today(today)
    assert len(events) >= 1
    # Every event should be tagged with the provider's source
    assert all(e.source == "mock" for e in events)


def test_list_today_returns_empty_on_weekend(service: CalendarService) -> None:
    """The mock provider returns no events on weekends."""
    # Find the next Saturday
    today = date.today()
    while today.weekday() != 5:
        today += timedelta(days=1)
    events = service.list_today(today)
    assert events == []


def test_list_today_events_are_sorted_by_start(service: CalendarService) -> None:
    """Returned events are always sorted by start time."""
    today = _next_weekday(date.today())
    events = service.list_today(today)
    starts = [e.start_at for e in events]
    assert starts == sorted(starts)


# ---------------------------------------------------------------------------
# Failure handling
# ---------------------------------------------------------------------------


class _BrokenProvider(CalendarProvider):
    """A provider whose every call raises an exception."""

    source_name = "broken"

    def is_configured(self) -> bool:
        return True

    def list_events_for_date(self, target_date):
        raise RuntimeError("provider exploded")

    def list_events_for_range(self, start_date, end_date):
        raise RuntimeError("provider exploded")


def test_provider_exception_returns_empty_list() -> None:
    """A provider exception is caught — caller sees an empty list, not a crash."""
    service = CalendarService(_BrokenProvider())
    assert service.list_today(date.today()) == []
    assert service.list_local_day(date.today(), ZoneInfo("UTC")) == []


def test_is_available_false_when_provider_not_configured() -> None:
    """A provider that reports unconfigured propagates that to the service."""
    mock_provider = MagicMock(spec=CalendarProvider)
    mock_provider.is_configured.return_value = False
    service = CalendarService(mock_provider)
    assert service.is_available is False


# ---------------------------------------------------------------------------
# list_local_day — the user's wall-clock day, not the UTC day
# ---------------------------------------------------------------------------


def _event(event_id: str, start: datetime, end: datetime, all_day: bool = False) -> CalendarEvent:
    """Build a CalendarEvent for the fixed-events provider."""
    return CalendarEvent(
        id=event_id, source="fixed", title=event_id, start_at=start, end_at=end, all_day=all_day
    )


class _FixedProvider(CalendarProvider):
    """Returns the same events for any range, recording what was asked."""

    source_name = "fixed"

    def __init__(self, events: list[CalendarEvent]) -> None:
        self.events = events
        self.ranges: list[tuple[date, date]] = []

    def is_configured(self) -> bool:
        return True

    def list_events_for_date(self, target_date):
        return self.events

    def list_events_for_range(self, start_date, end_date):
        self.ranges.append((start_date, end_date))
        return self.events


NEW_YORK = ZoneInfo("America/New_York")
DAY = date(2026, 11, 30)


def test_list_local_day_fetches_the_utc_days_around_the_local_day() -> None:
    """A local day can span two UTC days, so the provider is asked for both sides."""
    provider = _FixedProvider([])
    CalendarService(provider).list_local_day(DAY, NEW_YORK)
    assert provider.ranges == [(date(2026, 11, 29), date(2026, 12, 1))]


def test_list_local_day_keeps_evening_events_that_fall_on_the_next_utc_day() -> None:
    """8pm in New York is 1am UTC tomorrow — still today for the user."""
    evening = datetime(2026, 12, 1, 1, 0, tzinfo=UTC)
    provider = _FixedProvider([_event("dinner", evening, evening + timedelta(hours=1))])
    events = CalendarService(provider).list_local_day(DAY, NEW_YORK)
    assert [e.id for e in events] == ["dinner"]


def test_list_local_day_drops_events_outside_the_local_day() -> None:
    """Events wholly before local midnight or after the next one are left out."""
    yesterday = datetime(2026, 11, 30, 3, 0, tzinfo=UTC)  # 10pm Nov 29 in New York
    tomorrow = datetime(2026, 12, 1, 6, 0, tzinfo=UTC)  # 1am Dec 1 in New York
    provider = _FixedProvider(
        [
            _event("late-yesterday", yesterday, yesterday + timedelta(hours=1)),
            _event("early-tomorrow", tomorrow, tomorrow + timedelta(hours=1)),
        ]
    )
    assert CalendarService(provider).list_local_day(DAY, NEW_YORK) == []


def test_list_local_day_keeps_an_event_running_across_midnight() -> None:
    """An event that started yesterday and ends today overlaps today."""
    start = datetime(2026, 11, 30, 4, 0, tzinfo=UTC)  # 11pm Nov 29 local
    provider = _FixedProvider([_event("overnight", start, start + timedelta(hours=2))])
    assert [e.id for e in CalendarService(provider).list_local_day(DAY, NEW_YORK)] == ["overnight"]


def test_list_local_day_keeps_a_point_event_at_its_start() -> None:
    """A zero-length event counts on the day it starts."""
    at = datetime(2026, 11, 30, 15, 0, tzinfo=UTC)
    provider = _FixedProvider([_event("reminder", at, at)])
    assert len(CalendarService(provider).list_local_day(DAY, NEW_YORK)) == 1


def test_list_local_day_matches_all_day_events_by_date() -> None:
    """All-day events belong to their dates in every timezone, not shifted by offset."""

    def all_day(event_id: str, d: date) -> CalendarEvent:
        return _event(
            event_id,
            datetime.combine(d, datetime.min.time(), tzinfo=UTC),
            datetime.combine(d, datetime.max.time(), tzinfo=UTC),
            all_day=True,
        )

    provider = _FixedProvider(
        [
            all_day("yesterday", date(2026, 11, 29)),
            all_day("today", DAY),
            all_day("tomorrow", date(2026, 12, 1)),
        ]
    )
    assert [e.id for e in CalendarService(provider).list_local_day(DAY, NEW_YORK)] == ["today"]


def test_list_local_day_is_sorted() -> None:
    """Results come back sorted by start time."""
    a = datetime(2026, 11, 30, 20, 0, tzinfo=UTC)
    b = datetime(2026, 11, 30, 14, 0, tzinfo=UTC)
    provider = _FixedProvider(
        [_event("a", a, a + timedelta(hours=1)), _event("b", b, b + timedelta(hours=1))]
    )
    assert [e.id for e in CalendarService(provider).list_local_day(DAY, NEW_YORK)] == ["b", "a"]
