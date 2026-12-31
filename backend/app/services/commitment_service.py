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
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from app.models.commitment import (
    CommitmentCreate,
    CommitmentKind,
    CommitmentResponse,
    CommitmentStatus,
    CommitmentUpdate,
    Recurrence,
)
from app.repositories.commitment_repository import CommitmentRepository
from app.services.alarm_rules import next_ring, ring_after_done
from app.services.commitment_kinds import kind_fields
from app.services.follow_up_rules import first_day, interval_days, next_due, questions_after
from app.services.timezone_utils import resolve_timezone, to_user_date

logger = logging.getLogger(__name__)

# The phone keeps times in whole milliseconds, the database in microseconds.
_CLIENT_TIME_PRECISION = timedelta(milliseconds=1)


def _utc_now() -> datetime:
    """The current moment, tz-aware in UTC."""
    return datetime.now(UTC)


class CommitmentService:
    """Business logic for Commitments (scoped by user_id)."""

    def __init__(
        self, repo: CommitmentRepository, *, clock: Callable[[], datetime] = _utc_now
    ) -> None:
        """
        Args:
            repo: Data access.
            clock: The current moment (tz-aware); injectable for tests.
        """
        self._repo = repo
        self._clock = clock

    def _today(self, user_tz: ZoneInfo) -> date:
        """The user's local date right now."""
        return self._clock().astimezone(user_tz).date()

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

    def create(
        self,
        user_id: UUID,
        payload: CommitmentCreate,
        user_tz: ZoneInfo | None = None,
        asked_at: datetime | None = None,
    ) -> CommitmentResponse:
        """
        Create a new commitment owned by user_id.

        The kind's defaults apply (ADR-0041): a focus block is guarded, a
        meeting/event/reminder is not, and a timed meeting, event or focus
        block with no length gets its kind's default length. No kind means
        one is inferred.

        A follow-up, or anything repeating every N days, that was given no
        time is a day task (ADR-0049): it gets a day, and no reminder.

        An alarm (ADR-0050) rings at its time, or the next such time when that
        has passed, with no lead, phrase or star.

        Args:
            user_id: The owner.
            payload: What to create.
            user_tz: The user's timezone, for "today" (UTC if unknown).
            asked_at: When the user asked, which decides whether an alarm's
                time has passed (now if not given).

        Returns:
            The commitment, with any follow-up questions worth asking now.
        """
        tz = user_tz or resolve_timezone(None)
        logger.info("Creating commitment for user %s: %r", user_id, payload.text[:50])
        kind, duration, focus = kind_fields(
            payload.kind, payload.due_at is not None, payload.duration_minutes, payload.focus
        )
        recurrence, every = self._repeat(payload.recurrence, payload.repeat_every_days)
        if kind is CommitmentKind.ALARM:
            payload = self._as_alarm(payload, recurrence, asked_at or self._clock(), tz)
        due_on = payload.due_on if payload.due_at is None else None
        if payload.due_at is None and due_on is None and self._is_day_task(kind, every):
            due_on = first_day(kind, interval_days(recurrence, every), self._today(tz))
        with self._repo.atomic():
            if payload.must_do:
                self._repo.clear_must_do(user_id)
            created = self._repo.create(
                user_id=user_id,
                text=payload.text,
                due_at=payload.due_at,
                due_on=due_on,
                recurrence=recurrence.value,
                repeat_every_days=every,
                reminder_lead_minutes=0 if due_on else payload.reminder_lead_minutes,
                reminder_phrase=None if due_on else payload.reminder_phrase,
                group_name=payload.group_name,
                duration_minutes=duration,
                focus=focus,
                kind=kind.value,
                must_do=payload.must_do,
            )
        return self._with_questions(created, tz)

    def _as_alarm(
        self, payload: CommitmentCreate, recurrence: Recurrence, asked_at: datetime, tz: ZoneInfo
    ) -> CommitmentCreate:
        """The new alarm set for a time after `asked_at`, without what an alarm never has."""
        assert payload.due_at is not None
        return payload.model_copy(
            update={
                "due_at": next_ring(payload.due_at, recurrence, asked_at, tz),
                "reminder_lead_minutes": 0,
                "reminder_phrase": None,
                "must_do": False,
            }
        )

    @staticmethod
    def _is_day_task(kind: CommitmentKind | None, repeat_every_days: int | None) -> bool:
        """Whether an item with no time belongs to a day rather than to 'anytime'."""
        return kind is CommitmentKind.FOLLOW_UP or repeat_every_days is not None

    @staticmethod
    def _repeat(recurrence: Recurrence, every: int | None) -> tuple[Recurrence, int | None]:
        """(recurrence, N) made consistent: N means every N days, and without N it is a one-off."""
        if every is not None:
            return Recurrence.EVERY_N_DAYS, every
        return (Recurrence.NONE if recurrence is Recurrence.EVERY_N_DAYS else recurrence), None

    def _with_questions(self, commitment: CommitmentResponse, tz: ZoneInfo) -> CommitmentResponse:
        """The commitment, carrying what is worth asking about it right now."""
        questions = questions_after(commitment, self._today(tz), tz)
        return commitment.model_copy(update={"follow_up_questions": questions})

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
        user_tz: ZoneInfo | None = None,
        asked_at: datetime | None = None,
    ) -> CommitmentResponse | None:
        """
        Apply a partial update, scoped to the owner. Only non-None fields in
        the payload change — so the edit UI can reschedule (new due_at), rename
        (new text), or mark done (new status).

        Args:
            user_id: The owner.
            commitment_id: The commitment to change.
            payload: The fields to change.
            user_tz: The user's timezone, for the day it was done on (UTC if
                unknown).
            asked_at: When the user asked, which decides whether an alarm's
                new time has passed (now if not given).

        Returns:
            The updated commitment, or None if this user has no such one.
        """
        tz = user_tz or resolve_timezone(None)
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
                if self._already_finished(existing, payload.occurrence_due_at):
                    logger.info("Ignoring a repeated Done for commitment %s", commitment_id)
                    return existing
                return self._roll_forward(user_id, existing, tz)

        # One must-do at a time (ADR-0044): starring this one unstars the rest,
        # in the same transaction, and only once it is known to exist.
        if payload.must_do and self._repo.get(user_id, commitment_id) is None:
            return None
        with self._repo.atomic():
            return self._apply_update(
                user_id, commitment_id, payload, asked_at or self._clock(), tz
            )

    def _apply_update(
        self,
        user_id: UUID,
        commitment_id: UUID,
        payload: CommitmentUpdate,
        asked_at: datetime,
        tz: ZoneInfo,
    ) -> CommitmentResponse | None:
        """
        Write a non-completing partial update (see update()).

        Args:
            user_id: The owner.
            commitment_id: The commitment to change.
            payload: The PATCH body.
            asked_at: When the user asked.
            tz: The user's timezone.

        Returns:
            The updated commitment, or None if it doesn't exist.
        """
        before = self._repo.get(user_id, commitment_id)
        if payload.must_do and (payload.kind or (before and before.kind)) is CommitmentKind.ALARM:
            payload = payload.model_copy(update={"must_do": False})  # never starred (ADR-0050)
        if payload.must_do:
            self._repo.clear_must_do(user_id, except_id=commitment_id)
        clears_due = self._clears_field(payload, "due_at") and payload.due_on is None
        if payload.due_at is None and payload.due_on is not None:
            payload = self._as_day_task(payload)
        elif self._may_need_day(payload):
            payload = self._with_day(user_id, commitment_id, payload, tz)
            clears_due = clears_due and payload.due_on is None
        if payload.kind is not None and not clears_due and payload.due_on is None:
            payload = self._with_kind_fields(user_id, commitment_id, payload)
        if before is not None and CommitmentKind.ALARM in (payload.kind, before.kind):
            timeless = clears_due or payload.due_on is not None
            payload = self._with_alarm_fields(before, payload, timeless, asked_at, tz)
        recurrence, every = payload.recurrence, payload.repeat_every_days
        if every is not None:
            recurrence = Recurrence.EVERY_N_DAYS
        elif recurrence is Recurrence.EVERY_N_DAYS:
            recurrence = None  # no N given: leave how it repeats alone
        updated = self._repo.update(
            user_id,
            commitment_id,
            text=payload.text,
            due_at=payload.due_at,
            due_on=payload.due_on,
            status=payload.status,
            recurrence=recurrence.value if recurrence is not None else None,
            repeat_every_days=every,
            times_done=payload.times_done,
            last_done_on=payload.last_done_on,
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
        if updated is not None and self._clears_field(payload, "last_done_on"):
            updated = self._repo.clear_last_done_on(user_id, commitment_id)
        if (
            before is not None
            and updated is not None
            and payload.reminder_phrase is None
            and self._outdates_phrase(before, updated)
        ):
            updated = self._repo.clear_reminder_phrase(user_id, commitment_id)
        if updated is not None and updated.kind is CommitmentKind.ALARM and updated.reminder_phrase:
            updated = self._repo.clear_reminder_phrase(user_id, commitment_id)
        return updated

    @staticmethod
    def _already_finished(existing: CommitmentResponse, occurrence: datetime | None) -> bool:
        """
        Whether a repeating commitment is already past the occurrence a Done
        is for: that Done was applied before and its reply was lost (ADR-0052).

        Args:
            existing: The commitment as it is now.
            occurrence: The due_at the client finished, or None if it didn't say.

        Returns:
            True when the Done must be ignored.
        """
        if occurrence is None or existing.due_at is None:
            return False
        return existing.due_at - occurrence >= _CLIENT_TIME_PRECISION

    def _roll_forward(
        self, user_id: UUID, existing: CommitmentResponse, tz: ZoneInfo
    ) -> CommitmentResponse | None:
        """
        Finish one occurrence of a repeating commitment: the same row moves to
        its next time or day and stays open, so there is never a second copy.
        """
        due_at, due_on = None, None
        today = self._today(tz)
        if existing.recurrence is Recurrence.EVERY_N_DAYS or existing.due_on is not None:
            due_at, due_on = next_due(existing, today, tz)
        elif existing.due_at is not None and existing.kind is CommitmentKind.ALARM:
            due_at = ring_after_done(existing.due_at, existing.recurrence, self._clock(), tz)
            if due_at == existing.due_at:
                return existing  # this one was already finished
        elif existing.due_at is not None:
            due_at = self._next_occurrence(existing.due_at, existing.recurrence)
        logger.info("Recurring commitment %s rolled forward to %s", existing.id, due_at or due_on)
        rolled = self._repo.update(
            user_id,
            existing.id,
            due_at=due_at,
            due_on=due_on,
            status=CommitmentStatus.OPEN,
            times_done=existing.times_done + 1,
            last_done_on=today,
        )
        # A rolled-forward occurrence is a new instance, not the same
        # dormant plan — clear any stale-check state so the new
        # occurrence starts fresh (ADR-0017).
        self._repo.clear_stale_check(user_id, existing.id)
        return self._with_questions(rolled, tz) if rolled is not None else None

    @staticmethod
    def _as_day_task(payload: CommitmentUpdate) -> CommitmentUpdate:
        """The update with what needs a time (length, guard, lead) cleared, as it now has a day."""
        return payload.model_copy(
            update={"duration_minutes": None, "focus": False, "reminder_lead_minutes": 0}
        )

    @staticmethod
    def _may_need_day(payload: CommitmentUpdate) -> bool:
        """Whether this update could leave a follow-up or every-N-days item with no day."""
        return payload.due_at is None and (
            "due_at" in payload.model_fields_set
            or payload.repeat_every_days is not None
            or payload.kind is CommitmentKind.FOLLOW_UP
        )

    def _with_day(
        self, user_id: UUID, commitment_id: UUID, payload: CommitmentUpdate, tz: ZoneInfo
    ) -> CommitmentUpdate:
        """
        The update, with a day added when a follow-up or every-N-days item
        would otherwise have neither a time nor a day (ADR-0049): the day its
        cleared time was on, else the day a new one would start.
        """
        existing = self._repo.get(user_id, commitment_id)
        if existing is None or existing.due_on is not None:
            return payload
        if existing.due_at is not None and "due_at" not in payload.model_fields_set:
            return payload
        kind = payload.kind or existing.kind
        every = payload.repeat_every_days or existing.repeat_every_days
        if not self._is_day_task(kind, every):
            return payload
        if existing.due_at is not None:
            day = to_user_date(existing.due_at, tz)
        else:
            day = first_day(kind, every, self._today(tz))
        return self._as_day_task(payload.model_copy(update={"due_on": day}))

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

    def _with_alarm_fields(
        self,
        before: CommitmentResponse,
        payload: CommitmentUpdate,
        timeless: bool,
        asked_at: datetime,
        tz: ZoneInfo,
    ) -> CommitmentUpdate:
        """
        The update of something that is, or becomes, an alarm (ADR-0050).

        Args:
            before: The commitment before the update.
            payload: The update.
            timeless: Whether the update leaves it with no time.
            asked_at: When the user asked.
            tz: The user's timezone.

        Returns:
            The update with a new time moved to one after `asked_at`, and what
            an alarm never has cleared. An alarm sent the time it already has
            keeps it, even while it rings, and one reopened with a time (Undo
            of a Done) gets exactly that time back. With no time left it
            becomes a reminder.
        """
        if (payload.kind or before.kind) is not CommitmentKind.ALARM:
            return payload
        due_at = payload.due_at or before.due_at
        if timeless or due_at is None:
            return payload.model_copy(update={"kind": CommitmentKind.REMINDER})
        changes: dict[str, object] = {
            "duration_minutes": None,
            "focus": False,
            "must_do": False,
            "reminder_lead_minutes": 0,
        }
        same_time = (
            before.due_at is not None and abs(due_at - before.due_at) < _CLIENT_TIME_PRECISION
        )
        was_alarm = before.kind is CommitmentKind.ALARM
        reopened = payload.status is CommitmentStatus.OPEN and payload.due_at is not None
        if was_alarm and same_time:
            changes["due_at"] = before.due_at
        elif not (was_alarm and reopened):
            recurrence = payload.recurrence or before.recurrence
            changes["due_at"] = next_ring(due_at, recurrence, asked_at, tz)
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
