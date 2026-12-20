"""
calendar_service.py — Read events from one or more CalendarProvider(s).

For slice 7, the service holds ONE provider (Mock or Google). Slice 7b
will extend this to a list of providers so events from work + personal
accounts merge into a single view.

Failure mode: if a provider's API call raises, we log + return an empty
list rather than letting the exception bubble. Calendar context is
nice-to-have, not critical; the rest of the app should keep working
even if Google is down.
"""

import logging
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.models.event import CalendarEvent
from app.providers.calendar_provider import CalendarProvider

logger = logging.getLogger(__name__)


class CalendarService:
    """
    Returns events from the configured calendar provider.

    Wraps the provider in defensive error handling — failures degrade
    gracefully to empty event lists rather than crashing the request.
    """

    def __init__(self, provider: CalendarProvider) -> None:
        self._provider = provider

    @property
    def is_available(self) -> bool:
        """Whether the underlying provider can be queried right now."""
        return self._provider.is_configured()

    def list_today(self, today: date) -> list[CalendarEvent]:
        """Return today's events, sorted by start time."""
        return self._safely(
            lambda: self._provider.list_events_for_date(today),
            f"list_today({today})",
        )

    def list_local_day(self, day: date, tz: ZoneInfo) -> list[CalendarEvent]:
        """
        Return the events on `day` as the user's wall clock sees it.

        Providers answer by UTC calendar day, so this asks for the UTC days
        either side and keeps what overlaps local midnight-to-midnight. An
        all-day event is a date, not a span of instants, so it is kept by
        date: it belongs to the days it names in every timezone.

        Args:
            day: The user's local date.
            tz: The user's timezone.

        Returns:
            The overlapping events sorted by start time; empty on provider failure.
        """
        events = self._safely(
            lambda: self._provider.list_events_for_range(
                day - timedelta(days=1), day + timedelta(days=1)
            ),
            f"list_local_day({day}, {tz.key})",
        )
        day_start = datetime.combine(day, time.min, tzinfo=tz)
        day_end = datetime.combine(day + timedelta(days=1), time.min, tzinfo=tz)
        return [e for e in events if _on_local_day(e, day, day_start, day_end)]

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _safely(self, fetch_fn, label: str) -> list[CalendarEvent]:
        """Run a provider fetch; on exception, log + return empty."""
        try:
            events = fetch_fn()
        except Exception as e:
            logger.warning(f"Calendar provider failed in {label}: {e}")
            return []
        # Always sort by start time so callers don't need to.
        return sorted(events, key=lambda e: e.start_at)


def _on_local_day(event: CalendarEvent, day: date, day_start: datetime, day_end: datetime) -> bool:
    """Whether an event touches the local day [day_start, day_end)."""
    if event.all_day:
        # All-day events are stored as UTC midnight..23:59:59 of their dates.
        return event.start_at.astimezone(UTC).date() <= day <= event.end_at.astimezone(UTC).date()
    if event.end_at <= event.start_at:
        return day_start <= event.start_at < day_end
    return event.start_at < day_end and event.end_at > day_start
