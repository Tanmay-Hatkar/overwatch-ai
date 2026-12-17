"""
usage_service.py — Business logic for the private usage log (ADR-0035).

  - collects_for(): is the log on for this account? Only the owner
    (USAGE_REPORT_EMAIL) is ever logged, and only while
    settings.usage_log_enabled is on; no owner email means nobody.
  - settings(): that answer, for the app.
  - ingest(): validate an uploaded batch event by event and store it
    (idempotent per client event id). Off for this account -> store nothing.
  - events(): raw events for a local date range.
  - summary(): one local day, aggregated by usage_summary.summarize_day.

Every read is scoped to one user id; who that is was decided by the route's
auth dependency, never by the request body.
"""

import logging
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import ValidationError

from app.config import settings
from app.models.usage import (
    UsageBatchIn,
    UsageDaySummary,
    UsageEventIn,
    UsageEventsResponse,
    UsageIngestResponse,
    UsageSettingsResponse,
)
from app.models.user import UserResponse
from app.repositories.usage_repository import UsageRepository
from app.services.usage_summary import summarize_day

logger = logging.getLogger(__name__)


class DateRangeError(Exception):
    """A requested date range is backwards or too long."""


class UsageService:
    """Ingest, export and summarize one user's usage events."""

    def __init__(self, repo: UsageRepository, clock: type[datetime] = datetime) -> None:
        """
        Args:
            repo: Usage event data access.
            clock: Source of "now" (anything with a tz-aware `.now(tz)`);
                injectable so tests can pin time.
        """
        self._repo = repo
        self._clock = clock

    @staticmethod
    def collects_for(user: UserResponse) -> bool:
        """
        Whether this account's usage is logged.

        Args:
            user: The signed-in account.

        Returns:
            True only when the log is switched on and `user` is the owner
            (USAGE_REPORT_EMAIL, ignoring case). Unset email: False for all.
        """
        owner = settings.usage_report_email.strip().casefold()
        return settings.usage_log_enabled and bool(owner) and user.email.casefold() == owner

    def settings(self, user: UserResponse) -> UsageSettingsResponse:
        """Whether the app should collect events for this account."""
        return UsageSettingsResponse(enabled=self.collects_for(user))

    def ingest(self, user: UserResponse, batch: UsageBatchIn) -> UsageIngestResponse:
        """
        Store a batch of events for a user.

        Args:
            user: The account (from the session, never the body).
            batch: Raw events; each is validated on its own.

        Returns:
            Counts of accepted, duplicate and rejected events, and whether
            the log is on for this account. When it is off nothing is stored.

        Raises:
            sqlite3.DatabaseError: If the write fails.
        """
        if not self.collects_for(user):
            return UsageIngestResponse(accepted=0, duplicates=0, rejected=0, enabled=False)
        valid = [e for e in (self._validate(raw) for raw in batch.events) if e is not None]
        rejected = len(batch.events) - len(valid)
        accepted = self._repo.insert_many(user.id, valid) if valid else 0
        if rejected:
            logger.info("Usage upload for user %s: %d events rejected", user.id, rejected)
        return UsageIngestResponse(
            accepted=accepted,
            duplicates=len(valid) - accepted,
            rejected=rejected,
            enabled=True,
        )

    def _validate(self, raw: dict[str, Any]) -> UsageEventIn | None:
        """
        One event, validated and time-checked, or None to reject it.

        Rejects malformed events, unknown types, forbidden properties, and
        timestamps too far in the future (clock skew) or too old to be a
        late-draining offline queue.
        """
        try:
            event = UsageEventIn.model_validate(raw)
        except ValidationError:
            return None
        occurred = event.occurred_at
        if occurred.tzinfo is None:
            occurred = occurred.replace(tzinfo=UTC)
        now = self._clock.now(UTC)
        if occurred > now + timedelta(minutes=settings.usage_event_max_future_skew_minutes):
            return None
        if occurred < now - timedelta(days=settings.usage_event_max_age_days):
            return None
        return event.model_copy(update={"occurred_at": occurred})

    def events(self, user_id: UUID, start: date, end: date, tz: ZoneInfo) -> UsageEventsResponse:
        """
        Raw events whose local date falls in [start, end].

        Args:
            user_id: Owner.
            start: First local day (inclusive).
            end: Last local day (inclusive).
            tz: Zone the days are cut in.

        Returns:
            The events, oldest first, capped at settings.usage_query_max_events.

        Raises:
            DateRangeError: If end is before start or the range is too long.
        """
        if end < start:
            raise DateRangeError("end is before start")
        if (end - start).days + 1 > settings.usage_query_max_days:
            raise DateRangeError(f"at most {settings.usage_query_max_days} days per read")
        limit = settings.usage_query_max_events
        rows = self._repo.list_between(
            user_id,
            _local_midnight(start, tz),
            _local_midnight(end + timedelta(days=1), tz),
            limit + 1,
        )
        return UsageEventsResponse(
            start=start,
            end=end,
            timezone=tz.key,
            count=min(len(rows), limit),
            truncated=len(rows) > limit,
            events=rows[:limit],
        )

    def summary(self, user: UserResponse, day: date | None, tz: ZoneInfo) -> UsageDaySummary:
        """
        One local day's summary.

        Args:
            user: The account whose events are summarized.
            day: The local date, or None for today in `tz`.
            tz: Zone the day is cut in.

        Returns:
            The aggregated day.
        """
        day = day or self._clock.now(UTC).astimezone(tz).date()
        rows = self._repo.list_between(
            user.id,
            _local_midnight(day, tz),
            _local_midnight(day + timedelta(days=1), tz),
            settings.usage_query_max_events,
        )
        return summarize_day(
            rows, day, tz.key, self.collects_for(user), settings.usage_summary_top_n
        )


def _local_midnight(day: date, tz: ZoneInfo) -> datetime:
    """The instant a local day begins in `tz` (DST-safe via zoneinfo)."""
    return datetime.combine(day, time.min, tzinfo=tz)
