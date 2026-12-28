"""
briefing_service.py — Generate (and cache) natural-language morning briefings.

Pipeline for `get_today()`:
  1. Look up the cached briefing for today (if any).
  2. If cached AND no commitment has been updated since it was generated,
     return it. (Fast path: no LLM call.)
  3. Otherwise: fetch commitments, bucket by due-date, call the LLM,
     persist the result, return it.

Cache invalidation strategy: timestamp-based. We compare the briefing's
`generated_at` to the most recent `updated_at` of any commitment. If the
commitment table has changed since the briefing was generated, the
briefing is considered stale and we regenerate.

Limitation: this doesn't catch *deletions* (we have no tombstone). If a
commitment is deleted, the briefing may still mention it until the next
commitment mutation triggers regeneration, or the user hits "refresh"
(force_regenerate=True).
"""

import logging
from datetime import UTC, date, datetime
from uuid import UUID
from zoneinfo import ZoneInfo

from app.agents.orchestrator import call_llm
from app.models.briefing import BriefingResponse
from app.models.commitment import CommitmentResponse, CommitmentStatus
from app.models.event import CalendarEvent
from app.prompts.morning_briefing import SYSTEM_PROMPT, USER_TEMPLATE
from app.repositories.briefing_repository import BriefingRepository
from app.services.calendar_service import CalendarService
from app.services.commitment_service import CommitmentService
from app.services.timezone_utils import commitment_day, resolve_timezone

logger = logging.getLogger(__name__)


class BriefingGenerationError(Exception):
    """Raised when the LLM is unavailable or returns an empty response."""


class BriefingService:
    """
    Generates and caches morning briefings.

    Composed of:
      - CommitmentService (to fetch commitments + check freshness)
      - BriefingRepository (to read/write the cache)
    """

    def __init__(
        self,
        commitment_service: CommitmentService,
        repository: BriefingRepository,
        calendar_service: CalendarService | None = None,
    ) -> None:
        self._service = commitment_service
        self._repo = repository
        # calendar_service is optional — older callers (and tests that don't
        # care about events) can omit it. When omitted, briefings render
        # with "(none)" in the events section.
        self._calendar = calendar_service

    def get_today(
        self,
        user_id: UUID,
        force_regenerate: bool = False,
        user_tz: ZoneInfo | None = None,
    ) -> BriefingResponse:
        """
        Get this user's briefing for today — cached if fresh, else regenerated.

        Args:
            user_id: Owner of the briefing.
            force_regenerate: If True, skip the cache and always regenerate.
            user_tz: The user's IANA timezone (from the browser). Determines
                what "today" means — defaults to UTC if not supplied, which
                is wrong for any user not near UTC for a large chunk of every
                day (a commitment due this evening can already be "tomorrow"
                in UTC). See ADR-0023's follow-up.

        Returns:
            BriefingResponse with `cached=True` for cache hits,
            `cached=False` for fresh generations.

        Raises:
            BriefingGenerationError: If the LLM is unavailable when we need it.
        """
        today = datetime.now(user_tz or resolve_timezone(None)).date()

        if not force_regenerate:
            cached = self._repo.get_for_date(user_id, today)
            if cached is not None and self._is_cache_fresh(user_id, cached):
                logger.info("Returning cached briefing for user %s on %s", user_id, today)
                return cached

        return self._generate_and_save(user_id, today, user_tz or resolve_timezone(None))

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _is_cache_fresh(self, user_id: UUID, cached: BriefingResponse) -> bool:
        """
        Fresh if generated STRICTLY after the user's most recent commitment
        update. Equal timestamps are treated as stale (safer to regenerate).
        If the user has no commitments, the cache is trivially fresh.
        """
        latest = self._service.latest_commitment_update(user_id)
        if latest is None:
            return True
        return cached.generated_at > latest

    def _generate_and_save(self, user_id: UUID, today: date, user_tz: ZoneInfo) -> BriefingResponse:
        """Generate a fresh briefing and persist it (upsert) for this user+date."""
        today_commitments, overdue_commitments, floating_commitments = self._bucket_commitments(
            user_id, today, user_tz
        )
        events = self._fetch_events(today)

        user_prompt = USER_TEMPLATE.format(
            today_name=today.strftime("%A"),
            today_date=today.isoformat(),
            today_count=len(today_commitments),
            today_commitments=self._format_list(today_commitments, user_tz),
            overdue_count=len(overdue_commitments),
            overdue_commitments=self._format_list(overdue_commitments, user_tz),
            floating_count=len(floating_commitments),
            floating_commitments=self._format_list(floating_commitments, user_tz),
            events_count=len(events),
            events=self._format_events(events, user_tz),
        )

        raw = call_llm(
            system_prompt=SYSTEM_PROMPT,
            user_prompt=user_prompt,
        )

        if not raw or not raw.strip():
            raise BriefingGenerationError("LLM returned empty briefing")

        fresh = BriefingResponse(
            content=raw.strip(),
            today_count=len(today_commitments),
            overdue_count=len(overdue_commitments),
            floating_count=len(floating_commitments),
            # Use UTC to match CommitmentRepository's storage convention.
            # Comparing naive vs aware datetimes raises TypeError.
            generated_at=datetime.now(UTC),
            cached=False,  # this generation is fresh
        )

        # Persist to cache (upsert). The persisted version comes back marked
        # cached=True, but we return the fresh-flagged version to the caller
        # so the client sees this was a fresh generation.
        self._repo.save(user_id, fresh, today)

        logger.info(
            "Generated briefing for user %s on %s: %d today, %d overdue, %d floating, %d chars",
            user_id,
            today,
            len(today_commitments),
            len(overdue_commitments),
            len(floating_commitments),
            len(raw),
        )

        return fresh

    def _bucket_commitments(
        self, user_id: UUID, today: date, user_tz: ZoneInfo
    ) -> tuple[list[CommitmentResponse], list[CommitmentResponse], list[CommitmentResponse]]:
        """
        Split the user's open commitments into 'today', 'overdue', and
        'floating' buckets.

        Today:    open commitments with due_at on today's date (in the
                  user's timezone — due_at is stored UTC-aware, so this is
                  converted before comparison; a commitment due this
                  evening shouldn't fall out of "today" just because it's
                  already tomorrow in UTC).
                  A day task (due_on, ADR-0047) goes by its day.
        Overdue:  open commitments with due_at before today.
        Floating: open commitments with no due_at at all — today's list,
                  written down without a clock time (ADR-0023). These used
                  to be silently excluded from the briefing entirely; now
                  they're surfaced as their own section so a day planned
                  without exact times still gets talked back to.
        Excluded: future due dates, and done/abandoned items.
        """
        all_open = self._service.list(user_id, status=CommitmentStatus.OPEN)

        today_bucket: list[CommitmentResponse] = []
        overdue_bucket: list[CommitmentResponse] = []
        floating_bucket: list[CommitmentResponse] = []

        for c in all_open:
            due_date = commitment_day(c.due_at, c.due_on, user_tz)
            if due_date is None:
                floating_bucket.append(c)
                continue
            if due_date == today:
                today_bucket.append(c)
            elif due_date < today:
                overdue_bucket.append(c)

        return today_bucket, overdue_bucket, floating_bucket

    @staticmethod
    def _format_list(commitments: list[CommitmentResponse], user_tz: ZoneInfo) -> str:
        """Format a list of commitments as a multi-line string for the prompt."""
        if not commitments:
            return "(none)"
        lines = []
        for c in commitments:
            if c.due_at is not None:
                time_str = c.due_at.astimezone(user_tz).strftime("%I:%M %p").lstrip("0")
                lines.append(f"- {c.text} (due {time_str})")
            else:
                lines.append(f"- {c.text}")
        return "\n".join(lines)

    def _fetch_events(self, today: date) -> list[CalendarEvent]:
        """Get today's calendar events, or an empty list if none available."""
        if self._calendar is None:
            return []
        return self._calendar.list_today(today)

    @staticmethod
    def _format_events(events: list[CalendarEvent], user_tz: ZoneInfo) -> str:
        """Format calendar events as a multi-line string for the prompt."""
        if not events:
            return "(none)"
        lines = []
        for e in events:
            time_str = e.start_at.astimezone(user_tz).strftime("%I:%M %p").lstrip("0")
            lines.append(f"- {time_str} {e.title}")
        return "\n".join(lines)

    # Backwards-compat alias for the old API name. Existing callers/tests
    # using generate_today() now go through the cache path. To force
    # regeneration, use get_today(force_regenerate=True).
    generate_today = get_today
