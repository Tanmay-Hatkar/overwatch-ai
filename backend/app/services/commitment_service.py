"""
commitment_service.py — Business logic layer for Commitments.

Sits between routes (HTTP) and the repository (data access). Every method
takes a user_id first, threaded from the `current_user` route dependency,
so all data access is scoped to the signed-in user (slice 12).

Note: uses `from __future__ import annotations` (PEP 563) so that the
`list[CommitmentResponse]` return-type annotations on the stale-check
query methods (added after the pre-existing `list()` method, which shadows
the builtin `list` within this class body) aren't evaluated eagerly.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from app.models.commitment import (
    CommitmentCreate,
    CommitmentResponse,
    CommitmentStatus,
    CommitmentUpdate,
    Recurrence,
)
from app.repositories.commitment_repository import CommitmentRepository
from app.services.commitment_kinds import kind_fields

logger = logging.getLogger(__name__)


class CommitmentService:
    """Business logic for Commitments (scoped by user_id)."""

    def __init__(self, repo: CommitmentRepository) -> None:
        self._repo = repo

    @contextmanager
    def atomic(self) -> Iterator[None]:
        """
        Make every write inside the block one transaction: all or nothing.

        Yields:
            Nothing; call this service's write methods inside the block.

        Raises:
            Exception: Whatever the block raised, after every write is rolled back.
        """
        with self._repo.atomic():
            yield

    def create(self, user_id: UUID, payload: CommitmentCreate) -> CommitmentResponse:
        """
        Create a new commitment owned by user_id.

        The kind's defaults apply (ADR-0041): a focus block is guarded, a
        meeting/event/reminder is not, and a timed meeting, event or focus
        block with no length gets its kind's default length. No kind means
        one is inferred.
        """
        logger.info("Creating commitment for user %s: %r", user_id, payload.text[:50])
        kind, duration, focus = kind_fields(
            payload.kind, payload.due_at is not None, payload.duration_minutes, payload.focus
        )
        with self._repo.atomic():
            if payload.must_do:
                self._repo.clear_must_do(user_id)
            return self._repo.create(
                user_id=user_id,
                text=payload.text,
                due_at=payload.due_at,
                recurrence=payload.recurrence.value,
                reminder_lead_minutes=payload.reminder_lead_minutes,
                reminder_phrase=payload.reminder_phrase,
                group_name=payload.group_name,
                duration_minutes=duration,
                focus=focus,
                kind=kind.value,
                must_do=payload.must_do,
            )

    def get(self, user_id: UUID, commitment_id: UUID) -> CommitmentResponse | None:
        """Fetch a commitment by id, scoped to its owner."""
        return self._repo.get(user_id, commitment_id)

    def list(
        self, user_id: UUID, status: CommitmentStatus | None = None
    ) -> list[CommitmentResponse]:
        """List a user's commitments, optionally filtered by status."""
        return self._repo.list(user_id, status=status)

    def update(
        self,
        user_id: UUID,
        commitment_id: UUID,
        payload: CommitmentUpdate,
    ) -> CommitmentResponse | None:
        """
        Apply a partial update, scoped to the owner. Only non-None fields in
        the payload change — so the edit UI can reschedule (new due_at), rename
        (new text), or mark done (new status).
        """
        logger.info("Updating commitment %s (user %s)", commitment_id, user_id)

        # Completing a RECURRING commitment doesn't close it — it rolls forward
        # to the next occurrence and stays open. So a daily routine reappears
        # tomorrow instead of vanishing when you tick it off tonight. A
        # recurring commitment with no due_at (a valid state — e.g. "stretch
        # every day" with no time) has no anchor to advance from, so it just
        # flips back to OPEN with due_at left at None, instead of being
        # skipped entirely and left permanently DONE.
        if payload.status == CommitmentStatus.DONE:
            existing = self._repo.get(user_id, commitment_id)
            if existing is not None and existing.recurrence != Recurrence.NONE:
                next_due = (
                    self._next_occurrence(existing.due_at, existing.recurrence)
                    if existing.due_at is not None
                    else None
                )
                logger.info("Recurring commitment %s rolled forward to %s", commitment_id, next_due)
                rolled = self._repo.update(
                    user_id,
                    commitment_id,
                    due_at=next_due,
                    status=CommitmentStatus.OPEN,
                )
                # A rolled-forward occurrence is a new instance, not the same
                # dormant plan — clear any stale-check state so the new
                # occurrence starts fresh (ADR-0017).
                self._repo.clear_stale_check(user_id, commitment_id)
                return rolled

        # One must-do at a time (ADR-0044): starring this one unstars the rest,
        # in the same transaction, and only once it is known to exist.
        if payload.must_do and self._repo.get(user_id, commitment_id) is None:
            return None
        with self._repo.atomic():
            return self._apply_update(user_id, commitment_id, payload)

    def _apply_update(
        self, user_id: UUID, commitment_id: UUID, payload: CommitmentUpdate
    ) -> CommitmentResponse | None:
        """
        Write a non-completing partial update (see update()).

        Args:
            user_id: The owner.
            commitment_id: The commitment to change.
            payload: The PATCH body.

        Returns:
            The updated commitment, or None if it doesn't exist.
        """
        if payload.must_do:
            self._repo.clear_must_do(user_id, except_id=commitment_id)
        clears_due = self._clears_field(payload, "due_at")
        before = self._repo.get(user_id, commitment_id)
        if payload.kind is not None and not clears_due:
            payload = self._with_kind_fields(user_id, commitment_id, payload)
        updated = self._repo.update(
            user_id,
            commitment_id,
            text=payload.text,
            due_at=payload.due_at,
            status=payload.status,
            recurrence=payload.recurrence.value if payload.recurrence is not None else None,
            reminder_lead_minutes=payload.reminder_lead_minutes,
            reminder_phrase=payload.reminder_phrase,
            group_name=payload.group_name,
            duration_minutes=payload.duration_minutes,
            focus=False if clears_due else payload.focus,
            kind=payload.kind.value if payload.kind is not None else None,
            must_do=payload.must_do,
        )
        if updated is not None and clears_due:
            updated = self._repo.set_due_at(user_id, commitment_id, None)
        if updated is not None and (clears_due or self._clears_field(payload, "duration_minutes")):
            updated = self._repo.set_duration_minutes(user_id, commitment_id, None)
        if (
            before is not None
            and updated is not None
            and payload.reminder_phrase is None
            and self._outdates_phrase(before, updated)
        ):
            updated = self._repo.clear_reminder_phrase(user_id, commitment_id)
        return updated

    @staticmethod
    def _outdates_phrase(before: CommitmentResponse, after: CommitmentResponse) -> bool:
        """
        Whether an update moved the commitment away from its phrase's time.

        The phrase is a sentence written for the time the commitment had then
        ("You said you'd study at 9:15"), so it must not outlive that time. A
        recurring commitment moved by whole periods (undoing a roll-forward)
        keeps its time of day and weekday, and so its phrase.

        Args:
            before: The commitment as it was.
            after: The commitment as updated.

        Returns:
            True when the phrase was written for a time that no longer holds.
        """
        if before.due_at is None or after.due_at is None:
            return before.due_at != after.due_at
        moved_by = after.due_at - before.due_at
        if before.recurrence == Recurrence.NONE:
            return moved_by != timedelta(0)
        period = timedelta(days=7 if before.recurrence == Recurrence.WEEKLY else 1)
        return moved_by % period != timedelta(0)

    def _with_kind_fields(
        self, user_id: UUID, commitment_id: UUID, payload: CommitmentUpdate
    ) -> CommitmentUpdate:
        """
        The update with the new kind's guarding and default length applied
        (ADR-0041), judged against the commitment as it will be after it.
        """
        existing = self._repo.get(user_id, commitment_id)
        if existing is None:
            return payload
        due_at = payload.due_at or existing.due_at
        duration = (
            payload.duration_minutes
            if "duration_minutes" in payload.model_fields_set
            else existing.duration_minutes
        )
        focus = payload.focus if payload.focus is not None else existing.focus
        _, new_duration, new_focus = kind_fields(payload.kind, due_at is not None, duration, focus)
        changes: dict[str, object] = {"focus": new_focus}
        if new_duration != duration:
            changes["duration_minutes"] = new_duration
        return payload.model_copy(update=changes)

    @staticmethod
    def _clears_field(payload: CommitmentUpdate, field: str) -> bool:
        """
        True when the client sent an explicit null for `field`.

        PATCH treats an omitted field as "leave unchanged"; only a field the
        client actually sent as null clears it. Clearing due_at also clears
        the block length and guard, since a block needs a start (ADR-0027).

        Args:
            payload: The PATCH body.
            field: The CommitmentUpdate field name to check.

        Returns:
            True if `field` was sent and is None.
        """
        return field in payload.model_fields_set and getattr(payload, field) is None

    @staticmethod
    def _next_occurrence(due_at: datetime, recurrence: Recurrence) -> datetime:
        """
        The next future occurrence after `due_at` for a daily/weekly recurrence.

        Advances by the period until the result is in the future, so a routine
        that was overdue for several days still lands on its next real slot.
        """
        delta = timedelta(days=1) if recurrence == Recurrence.DAILY else timedelta(days=7)
        nxt = due_at + delta
        now = datetime.now(UTC)
        while nxt <= now:
            nxt += delta
        return nxt

    def latest_commitment_update(self, user_id: UUID) -> datetime | None:
        """Timestamp of this user's most recently updated commitment, or None."""
        return self._repo.latest_update_time(user_id)

    def delete(self, user_id: UUID, commitment_id: UUID) -> bool:
        """Hard-delete a commitment by id, scoped to its owner."""
        logger.info("Deleting commitment %s (user %s)", commitment_id, user_id)
        return self._repo.delete(user_id, commitment_id)

    # ------------------------------------------------------------------
    # Stale-plan detection (ADR-0017)
    # ------------------------------------------------------------------

    def list_stale_candidates(
        self, user_id: UUID, updated_before: datetime, today: date
    ) -> list[CommitmentResponse]:
        """Open, dormant commitments eligible for a one-time check-in."""
        return self._repo.list_stale_candidates(user_id, updated_before, today)

    def mark_stale_check_sent(self, user_id: UUID, commitment_id: UUID) -> None:
        """Record that we've asked "still the plan?" about this commitment."""
        self._repo.mark_stale_check_sent(user_id, commitment_id)

    def list_pending_stale_checks(self, user_id: UUID) -> list[CommitmentResponse]:
        """Commitments asked about whose reply hasn't been processed yet."""
        return self._repo.list_pending_stale_checks(user_id)

    def acknowledge_stale_check(self, user_id: UUID, commitment_id: UUID) -> None:
        """Mark a pending stale check-in as resolved, so it's not re-intercepted."""
        self._repo.mark_stale_check_acknowledged(user_id, commitment_id)
