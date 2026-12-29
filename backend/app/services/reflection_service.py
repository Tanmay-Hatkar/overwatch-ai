"""
reflection_service.py — Generate (and cache) natural-language evening
reflections.

Pipeline for `get_today()` mirrors briefing_service.py's `get_today()`
exactly (see docs/adr/0004-briefing-caching-strategy.md, reused here per
docs/adr/0018-evening-reflection.md):
  1. Look up the cached reflection for today (if any).
  2. If cached AND no commitment has been updated since it was generated
     (strict `>` comparison — see ADR-0004), return it. No LLM call.
  3. Otherwise: fetch commitments, bucket by outcome, call the LLM,
     persist the result, return it.

Buckets are computed in Python from CommitmentService.list() — no new
repository queries needed:
  - done_today: status=done, touched today.
  - still_open: status=open and up to today: earlier, today's, and items with
    no day. This is the list the app shows under the note, so the count and
    the list agree; a later day's items are not "still open" tonight.
  - abandoned_today: status=abandoned, touched today.

Finishing a repeating commitment rolls it forward and reopens it instead of
closing it (ADR-0015), so it never reaches status=done. It counts as done
today by the day it was last finished (last_done_on, ADR-0052); moving or
renaming one never does.
"""

import logging
from datetime import UTC, date, datetime
from uuid import UUID
from zoneinfo import ZoneInfo

from app.agents.orchestrator import call_llm
from app.models.commitment import CommitmentResponse, CommitmentStatus, Recurrence
from app.models.reflection import ReflectionResponse
from app.prompts.evening_reflection import SYSTEM_PROMPT, USER_TEMPLATE
from app.repositories.reflection_repository import ReflectionRepository
from app.services.commitment_service import CommitmentService
from app.services.timezone_utils import commitment_day, resolve_timezone, to_user_date

logger = logging.getLogger(__name__)


class ReflectionGenerationError(Exception):
    """Raised when the LLM is unavailable or returns an empty response."""


class ReflectionService:
    """
    Generates and caches evening reflections.

    Composed of:
      - CommitmentService (to fetch commitments + check freshness)
      - ReflectionRepository (to read/write the cache)
    """

    def __init__(
        self,
        commitment_service: CommitmentService,
        repository: ReflectionRepository,
    ) -> None:
        self._service = commitment_service
        self._repo = repository

    def get_today(
        self,
        user_id: UUID,
        force_regenerate: bool = False,
        user_tz: ZoneInfo | None = None,
    ) -> ReflectionResponse:
        """
        Get this user's reflection for today — cached if fresh, else regenerated.

        Args:
            user_id: Owner of the reflection.
            force_regenerate: If True, skip the cache and always regenerate.
            user_tz: The user's IANA timezone (from the browser). Determines
                what "today" means, and what calendar day `updated_at`/
                `due_at` (both stored UTC-aware) land on when bucketing —
                defaults to UTC if not supplied. Previously this was
                hardcoded to UTC regardless of the caller, which silently
                misbucketed anything touched in the evening for any user
                not near UTC (see ADR-0023's follow-up).

        Returns:
            ReflectionResponse with `cached=True` for cache hits,
            `cached=False` for fresh generations.

        Raises:
            ReflectionGenerationError: If the LLM is unavailable when we
                need it.
        """
        tz = user_tz or resolve_timezone(None)
        today = datetime.now(tz).date()

        if not force_regenerate:
            cached = self._repo.get_for_date(user_id, today)
            if cached is not None and self._is_cache_fresh(user_id, cached):
                logger.info("Returning cached reflection for user %s on %s", user_id, today)
                return cached

        return self._generate_and_save(user_id, today, tz)

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _is_cache_fresh(self, user_id: UUID, cached: ReflectionResponse) -> bool:
        """
        Fresh if generated STRICTLY after the user's most recent commitment
        update (ADR-0004's exact rule). If the user has no commitments, the
        cache is trivially fresh.
        """
        latest = self._service.latest_commitment_update(user_id)
        if latest is None:
            return True
        return cached.generated_at > latest

    def _generate_and_save(
        self, user_id: UUID, today: date, user_tz: ZoneInfo
    ) -> ReflectionResponse:
        """Generate a fresh reflection and persist it (upsert) for this user+date."""
        done_today, still_open, abandoned_today = self._bucket_commitments(user_id, today, user_tz)

        user_prompt = USER_TEMPLATE.format(
            today_name=today.strftime("%A"),
            today_date=today.isoformat(),
            done_count=len(done_today),
            done_list=self._format_list(done_today),
            open_count=len(still_open),
            open_list=self._format_list(still_open),
            abandoned_count=len(abandoned_today),
            abandoned_list=self._format_list(abandoned_today),
        )

        raw = call_llm(system_prompt=SYSTEM_PROMPT, user_prompt=user_prompt)

        if not raw or not raw.strip():
            raise ReflectionGenerationError("LLM returned empty reflection")

        fresh = ReflectionResponse(
            content=raw.strip(),
            done_count=len(done_today),
            open_count=len(still_open),
            abandoned_count=len(abandoned_today),
            generated_at=datetime.now(UTC),
            cached=False,  # this generation is fresh
        )

        # Persist to cache (upsert). The persisted version comes back marked
        # cached=True, but we return the fresh-flagged version to the caller
        # so the client sees this was a fresh generation.
        self._repo.save(user_id, fresh, today)

        logger.info(
            "Generated reflection for user %s on %s: %d done, %d open, %d abandoned, %d chars",
            user_id,
            today,
            len(done_today),
            len(still_open),
            len(abandoned_today),
            len(raw),
        )

        return fresh

    def _bucket_commitments(
        self, user_id: UUID, today: date, user_tz: ZoneInfo
    ) -> tuple[list[CommitmentResponse], list[CommitmentResponse], list[CommitmentResponse]]:
        """
        Partition the user's commitments into done-today, still-open, and
        abandoned-today buckets for the reflection (see module docstring).

        `updated_at`/`due_at` are stored UTC-aware; converted to `user_tz`
        before taking `.date()` so "today" means the user's calendar day,
        not UTC's.
        """
        all_commitments = self._service.list(user_id)

        done_today: list[CommitmentResponse] = []
        still_open: list[CommitmentResponse] = []
        abandoned_today: list[CommitmentResponse] = []

        for c in all_commitments:
            touched_today = to_user_date(c.updated_at, user_tz) == today
            if c.status == CommitmentStatus.DONE and touched_today:
                done_today.append(c)
            elif c.status == CommitmentStatus.ABANDONED and touched_today:
                abandoned_today.append(c)
            elif c.status == CommitmentStatus.OPEN:
                finished_today = self._repeats_and_done_on(c, today)
                if finished_today:
                    done_today.append(c)
                if self._is_still_open(c, today, finished_today, user_tz):
                    still_open.append(c)

        return done_today, still_open, abandoned_today

    @staticmethod
    def _repeats_and_done_on(c: CommitmentResponse, today: date) -> bool:
        """Whether an open repeating commitment was finished today."""
        return c.recurrence is not Recurrence.NONE and c.last_done_on == today

    @staticmethod
    def _is_still_open(
        c: CommitmentResponse, today: date, finished_today: bool, user_tz: ZoneInfo
    ) -> bool:
        """
        Whether an open commitment is on tonight's "still open" list. The app
        applies the same rule to its list (mobile/src/lib/today.js, stillOpen).

        Args:
            c: An open commitment.
            today: The user's local date.
            finished_today: Whether it repeats and was finished today.
            user_tz: The user's timezone.

        Returns:
            True for today or earlier. One with no day is, unless it repeats
            and was finished today: it has no time that could move on.
        """
        day = commitment_day(c.due_at, c.due_on, user_tz)
        return not finished_today if day is None else day <= today

    @staticmethod
    def _format_list(commitments: list[CommitmentResponse]) -> str:
        """Format a list of commitments as a multi-line string for the prompt."""
        if not commitments:
            return "(none)"
        return "\n".join(f"- {c.text}" for c in commitments)
