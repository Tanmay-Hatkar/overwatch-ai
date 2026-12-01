"""
focus_service.py — Business logic for focus rules (ADR-0029).

Orchestrates the commitment and focus repositories:

  - distraction target CRUD, with a per-user cap and duplicate detection
  - today's focus plan (guarded blocks + targets) for clients to cache
  - recording focus outcomes against the user's own blocks

Which blocks are guarded on a given day is decided by the pure rules in
focus_rules.py. This class only supplies them with data and a clock.
"""

import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from app.config import settings
from app.models.focus import (
    DistractionTargetCreate,
    DistractionTargetResponse,
    FocusEventCreate,
    FocusEventResponse,
    FocusTodayResponse,
)
from app.repositories.commitment_repository import CommitmentRepository
from app.repositories.focus_repository import FocusRepository
from app.services.focus_rules import guarded_blocks_for_day

logger = logging.getLogger(__name__)


class TargetLimitError(Exception):
    """The user already has the maximum number of distraction targets."""


class FutureEventError(Exception):
    """A focus event claims to have happened in the future."""


class FocusService:
    """Distraction targets, today's focus plan, and focus outcomes."""

    def __init__(
        self,
        focus_repo: FocusRepository,
        commitment_repo: CommitmentRepository,
        clock: type[datetime] = datetime,
    ) -> None:
        """
        Args:
            focus_repo: Distraction target and focus event data access.
            commitment_repo: Commitment data access (the blocks).
            clock: Source of "now" (anything with a tz-aware `.now(tz)`);
                injectable so tests can pin the day.
        """
        self._focus = focus_repo
        self._commitments = commitment_repo
        self._clock = clock

    # ------------------------------------------------------------------
    # Distraction targets
    # ------------------------------------------------------------------

    def list_targets(self, user_id: UUID) -> list[DistractionTargetResponse]:
        """Every distraction target the user has."""
        return self._focus.list_targets(user_id)

    def add_target(
        self, user_id: UUID, payload: DistractionTargetCreate
    ) -> DistractionTargetResponse:
        """
        Add a distraction target.

        Args:
            user_id: Owner.
            payload: Validated, normalized kind + value.

        Returns:
            The stored target.

        Raises:
            TargetLimitError: If the user is at settings.focus_max_targets.
            DuplicateTargetError: If the same kind + value already exists.
        """
        if self._focus.count_targets(user_id) >= settings.focus_max_targets:
            raise TargetLimitError(f"At most {settings.focus_max_targets} distraction targets")
        logger.info("Adding %s distraction target for user %s", payload.kind.value, user_id)
        return self._focus.create_target(user_id, payload.kind, payload.value)

    def delete_target(self, user_id: UUID, target_id: UUID) -> bool:
        """Remove a target. Returns False if it isn't this user's."""
        return self._focus.delete_target(user_id, target_id)

    # ------------------------------------------------------------------
    # Today's plan
    # ------------------------------------------------------------------

    def today(self, user_id: UUID, user_tz: ZoneInfo) -> FocusTodayResponse:
        """
        Today's guarded blocks plus the user's targets, in one payload.

        Args:
            user_id: Owner.
            user_tz: The user's zone; decides which day "today" is.

        Returns:
            The plan clients cache and evaluate against on the device.
        """
        now = self._clock.now(UTC)
        day = now.astimezone(user_tz).date()
        blocks = guarded_blocks_for_day(self._commitments.list(user_id), day, user_tz)
        return FocusTodayResponse(
            day=day,
            timezone=user_tz.key,
            generated_at=now,
            blocks=blocks,
            targets=self._focus.list_targets(user_id),
        )

    # ------------------------------------------------------------------
    # Focus events
    # ------------------------------------------------------------------

    def record_event(self, user_id: UUID, payload: FocusEventCreate) -> FocusEventResponse | None:
        """
        Store what the user did about a nudge during a guarded block.

        Args:
            user_id: Owner.
            payload: Block id, outcome, and when (naive = UTC).

        Returns:
            The stored event, or None if the block isn't this user's.

        Raises:
            FutureEventError: If occurred_at is ahead of now by more than
                the allowed clock skew.
        """
        occurred_at = payload.occurred_at
        if occurred_at.tzinfo is None:
            occurred_at = occurred_at.replace(tzinfo=UTC)
        skew = timedelta(minutes=settings.focus_event_max_future_skew_minutes)
        if occurred_at > self._clock.now(UTC) + skew:
            raise FutureEventError("occurred_at is in the future")
        if self._commitments.get(user_id, payload.block_id) is None:
            return None
        logger.info(
            "Focus event %s on block %s (user %s)", payload.outcome.value, payload.block_id, user_id
        )
        return self._focus.create_event(user_id, payload.block_id, payload.outcome, occurred_at)
