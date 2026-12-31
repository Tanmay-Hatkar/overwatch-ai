"""
commitment_repository.py — Data access for the Commitment entity.

The repository owns all SQL for Commitments. No business logic lives here —
just reads, writes, and conversions between database rows and domain objects.

Multi-tenancy (slice 12): every method takes a user_id as its first
parameter. Reads filter by it; writes stamp it. There is no "all users"
path — that boundary is the safety net against cross-tenant leaks.

Note: uses `from __future__ import annotations` (PEP 563) so that the
`list[CommitmentResponse]` return-type annotations on the stale-check
query methods (added after the pre-existing `list()` method, which shadows
the builtin `list` within this class body) aren't evaluated eagerly.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from app.database import Connection
from app.models.commitment import (
    CommitmentKind,
    CommitmentResponse,
    CommitmentStatus,
    Recurrence,
)


class CommitmentRepository:
    """Data access class for Commitment records (scoped by user_id)."""

    def __init__(self, conn: Connection) -> None:
        """
        Args:
            conn: An open database connection. The repository does NOT manage
                the connection lifecycle (caller owns it).
        """
        self._conn = conn
        self._deferring = False

    @contextmanager
    def atomic(self) -> Iterator[None]:
        """
        Run several writes as one transaction: all are saved, or none are.

        Inside the block each write's commit is deferred; a clean exit
        commits them together, and an exception rolls every one back. A
        block nested in another joins the outer transaction.

        Yields:
            Nothing; write through this repository inside the block.

        Raises:
            Exception: Whatever the block raised, after the rollback.
        """
        if self._deferring:
            yield
            return
        self._deferring = True
        try:
            yield
        except BaseException:
            self._conn.rollback()
            raise
        else:
            self._conn.commit()
        finally:
            self._deferring = False

    def _commit(self) -> None:
        """Commit the current write, unless it belongs to an atomic() block."""
        if not self._deferring:
            self._conn.commit()

    def create(
        self,
        user_id: UUID,
        text: str,
        due_at: datetime | None,
        recurrence: str = "none",
        reminder_lead_minutes: int = 0,
        reminder_phrase: str | None = None,
        group_name: str = "",
        duration_minutes: int | None = None,
        focus: bool = False,
        kind: str = "todo",
        due_on: date | None = None,
        repeat_every_days: int | None = None,
        must_do: bool = False,
    ) -> CommitmentResponse:
        """
        Insert a new commitment owned by user_id.

        Args:
            user_id: Owner of the commitment.
            text: The commitment statement.
            due_at: Optional due timestamp.
            recurrence: 'none' | 'daily' | 'weekly' | 'every_n_days'.
            reminder_lead_minutes: Minutes before due_at to nudge (0 = exact).
            reminder_phrase: Optional natural check-in phrasing for reminder
                delivery (None = not generated; callers fall back to a template).
            group_name: Optional user-defined section label. '' = ungrouped.
            duration_minutes: Block length from due_at (None = no length).
            focus: Whether the block is guarded against distractions.
            kind: What sort of item it is (ADR-0041), e.g. 'todo', 'meeting'.
            due_on: Its day, when it has no due_at (ADR-0049).
            repeat_every_days: N for recurrence 'every_n_days', else None.
            must_do: Whether it is the user's starred must-do (ADR-0044).

        Returns:
            The newly created commitment.
        """
        new_id = uuid4()
        now = datetime.now(UTC)
        status = CommitmentStatus.OPEN.value

        self._conn.execute(
            """
            INSERT INTO commitments
                (id, user_id, text, due_at, status, recurrence, reminder_lead_minutes,
                 reminder_phrase, group_name, duration_minutes, focus, kind,
                 due_on, repeat_every_days, must_do, created_at, updated_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                new_id,
                user_id,
                text,
                due_at,
                status,
                recurrence,
                reminder_lead_minutes,
                reminder_phrase,
                group_name,
                duration_minutes,
                focus,
                kind,
                due_on,
                repeat_every_days,
                must_do,
                now,
                now,
            ),
        )
        self._commit()

        result = self.get(user_id, new_id)
        assert result is not None, "Just-inserted commitment unexpectedly missing"
        return result

    def get(self, user_id: UUID, commitment_id: UUID) -> CommitmentResponse | None:
        """
        Fetch one commitment by id, scoped to its owner.

        A commitment owned by a different user is invisible (returns None) —
        the right default for a multi-tenant system.
        """
        row = self._conn.execute(
            "SELECT * FROM commitments WHERE id = %s AND user_id = %s",
            (commitment_id, user_id),
        ).fetchone()
        return self._row_to_response(row) if row is not None else None

    def list(
        self, user_id: UUID, status: CommitmentStatus | None = None
    ) -> list[CommitmentResponse]:
        """
        List a user's commitments, optionally filtered by status, newest first.
        """
        if status is not None:
            rows = self._conn.execute(
                """
                SELECT * FROM commitments
                 WHERE user_id = %s AND status = %s
                 ORDER BY created_at DESC
                """,
                (user_id, status.value),
            ).fetchall()
        else:
            rows = self._conn.execute(
                "SELECT * FROM commitments WHERE user_id = %s ORDER BY created_at DESC",
                (user_id,),
            ).fetchall()
        return [self._row_to_response(row) for row in rows]

    def update(
        self,
        user_id: UUID,
        commitment_id: UUID,
        text: str | None = None,
        due_at: datetime | None = None,
        status: CommitmentStatus | None = None,
        recurrence: str | None = None,
        reminder_lead_minutes: int | None = None,
        reminder_phrase: str | None = None,
        group_name: str | None = None,
        duration_minutes: int | None = None,
        focus: bool | None = None,
        kind: str | None = None,
        due_on: date | None = None,
        repeat_every_days: int | None = None,
        times_done: int | None = None,
        last_done_on: date | None = None,
        must_do: bool | None = None,
    ) -> CommitmentResponse | None:
        """
        Partial update of a commitment, scoped to its owner.

        Only non-None fields are changed. To explicitly clear a due date,
        a duration or a last-done day, use set_due_at() /
        set_duration_minutes() / clear_last_done_on(). A time and a
        day replace each other (ADR-0049; due_at wins if both are given), and
        any other recurrence clears repeat_every_days.

        Returns:
            The updated commitment, or None if no such commitment for this user.
        """
        existing = self.get(user_id, commitment_id)
        if existing is None:
            return None

        updates: dict[str, object] = {}
        if text is not None:
            updates["text"] = text
        if due_at is not None:
            updates["due_at"] = due_at
            updates["due_on"] = None
        elif due_on is not None:
            updates["due_on"] = due_on
            updates["due_at"] = None
        if status is not None:
            updates["status"] = status.value
        if recurrence is not None:
            updates["recurrence"] = recurrence
            updates["repeat_every_days"] = repeat_every_days
        if times_done is not None:
            updates["times_done"] = times_done
        if last_done_on is not None:
            updates["last_done_on"] = last_done_on
        if reminder_lead_minutes is not None:
            updates["reminder_lead_minutes"] = reminder_lead_minutes
        if reminder_phrase is not None:
            updates["reminder_phrase"] = reminder_phrase
        if group_name is not None:
            updates["group_name"] = group_name
        if duration_minutes is not None:
            updates["duration_minutes"] = duration_minutes
        if focus is not None:
            updates["focus"] = focus
        if kind is not None:
            updates["kind"] = kind
        if must_do is not None:
            updates["must_do"] = must_do

        if not updates:
            return existing

        updates["updated_at"] = datetime.now(UTC)

        set_clause = ", ".join(f"{key} = %s" for key in updates)
        values = [*updates.values(), commitment_id, user_id]
        self._conn.execute(
            f"UPDATE commitments SET {set_clause} WHERE id = %s AND user_id = %s",
            values,
        )
        self._commit()
        return self.get(user_id, commitment_id)

    def clear_must_do(self, user_id: UUID, except_id: UUID | None = None) -> None:
        """
        Unstar the user's other must-dos (ADR-0044), so at most one stays.

        Args:
            user_id: Owner whose commitments are unstarred.
            except_id: The commitment that keeps its star, if any.
        """
        self._conn.execute(
            """
            UPDATE commitments SET must_do = FALSE
             WHERE user_id = %s AND must_do AND id IS DISTINCT FROM %s
            """,
            (user_id, except_id),
        )
        self._commit()

    def set_due_at(
        self, user_id: UUID, commitment_id: UUID, due_at: datetime | None
    ) -> CommitmentResponse | None:
        """
        Set or CLEAR the due date explicitly (None clears it).

        Separate from update() because update() treats None as "leave
        unchanged"; this method treats None as "remove the due date".
        """
        existing = self.get(user_id, commitment_id)
        if existing is None:
            return None
        now = datetime.now(UTC)
        self._conn.execute(
            "UPDATE commitments SET due_at = %s, updated_at = %s, "
            "due_on = CASE WHEN %s THEN NULL ELSE due_on END "
            "WHERE id = %s AND user_id = %s",
            (due_at, now, due_at is not None, commitment_id, user_id),
        )
        self._commit()
        return self.get(user_id, commitment_id)

    def set_duration_minutes(
        self, user_id: UUID, commitment_id: UUID, duration_minutes: int | None
    ) -> CommitmentResponse | None:
        """
        Set or CLEAR the block length explicitly (None clears it).

        Separate from update() for the same reason as set_due_at(): update()
        treats None as "leave unchanged".

        Args:
            user_id: Owner of the commitment.
            commitment_id: The commitment to change.
            duration_minutes: New length in minutes, or None to clear it.

        Returns:
            The updated commitment, or None if no such commitment for this user.
        """
        if self.get(user_id, commitment_id) is None:
            return None
        now = datetime.now(UTC)
        self._conn.execute(
            "UPDATE commitments SET duration_minutes = %s, updated_at = %s "
            "WHERE id = %s AND user_id = %s",
            (duration_minutes, now, commitment_id, user_id),
        )
        self._commit()
        return self.get(user_id, commitment_id)

    def clear_last_done_on(self, user_id: UUID, commitment_id: UUID) -> CommitmentResponse | None:
        """
        Forget the day it was last finished: its only finish was undone.

        Args:
            user_id: Owner of the commitment.
            commitment_id: The commitment to change.

        Returns:
            The updated commitment, or None if no such commitment for this user.
        """
        self._conn.execute(
            "UPDATE commitments SET last_done_on = NULL, updated_at = %s "
            "WHERE id = %s AND user_id = %s",
            (datetime.now(UTC), commitment_id, user_id),
        )
        self._commit()
        return self.get(user_id, commitment_id)

    def clear_reminder_phrase(
        self, user_id: UUID, commitment_id: UUID
    ) -> CommitmentResponse | None:
        """
        Remove the reminder phrase, so reminders fall back to their template.

        Separate from update() for the same reason as set_due_at(): update()
        treats None as "leave unchanged".

        Args:
            user_id: Owner of the commitment.
            commitment_id: The commitment to change.

        Returns:
            The updated commitment, or None if no such commitment for this user.
        """
        self._conn.execute(
            "UPDATE commitments SET reminder_phrase = NULL, updated_at = %s "
            "WHERE id = %s AND user_id = %s",
            (datetime.now(UTC), commitment_id, user_id),
        )
        self._commit()
        return self.get(user_id, commitment_id)

    def latest_update_time(self, user_id: UUID) -> datetime | None:
        """Most recent updated_at across this user's commitments, or None."""
        row = self._conn.execute(
            "SELECT MAX(updated_at) AS latest FROM commitments WHERE user_id = %s",
            (user_id,),
        ).fetchone()
        if row is None or row["latest"] is None:
            return None
        return row["latest"]

    def delete(self, user_id: UUID, commitment_id: UUID) -> bool:
        """
        Hard-delete a commitment by id, scoped to its owner.

        Its focus events (ADR-0029) go with it (ON DELETE CASCADE).
        """
        cursor = self._conn.execute(
            "DELETE FROM commitments WHERE id = %s AND user_id = %s",
            (commitment_id, user_id),
        )
        self._commit()
        return cursor.rowcount > 0

    # ------------------------------------------------------------------
    # Stale-plan detection (ADR-0017)
    # ------------------------------------------------------------------

    def list_stale_candidates(
        self, user_id: UUID, updated_before: datetime, today: date
    ) -> list[CommitmentResponse]:
        """
        Open commitments that have gone quiet and are eligible for a
        one-time "still the plan?" check-in.

        Qualifies when ALL of:
          - status is open
          - never asked before (stale_check_sent_at IS NULL)
          - not touched since `updated_before` (dormant long enough)
          - has no due date, OR its due date is today or earlier (a plan
            for next week isn't stale yet — only ones whose moment has
            arrived, or has none, qualify)
          - is not a day task (due_on): those never buzz (ADR-0049)
          - is not an alarm: it rings, and is never asked about (ADR-0050)

        Args:
            user_id: Owner to scope the search to.
            updated_before: Cutoff — only commitments last touched at or
                before this timestamp are dormant enough to ask about.
            today: Only commitments with no due date, or due on/before
                this date (the due instant's UTC calendar day), qualify.

        Returns:
            Matching commitments, most recently updated first.
        """
        rows = self._conn.execute(
            """
            SELECT * FROM commitments
             WHERE user_id = %s
               AND status = %s
               AND stale_check_sent_at IS NULL
               AND updated_at <= %s
               AND due_on IS NULL
               AND kind <> 'alarm'
               AND (due_at IS NULL OR (due_at AT TIME ZONE 'UTC')::date <= %s)
             ORDER BY updated_at DESC
            """,
            (
                user_id,
                CommitmentStatus.OPEN.value,
                updated_before,
                today,
            ),
        ).fetchall()
        return [self._row_to_response(row) for row in rows]

    def mark_stale_check_sent(self, user_id: UUID, commitment_id: UUID) -> None:
        """
        Record that we've asked "still the plan?" about this commitment.

        This is a one-way door — once set, the commitment is never a stale
        candidate again (see list_stale_candidates), fulfilling the "fires
        once per commitment, ever" guarantee.
        """
        now = datetime.now(UTC)
        self._conn.execute(
            "UPDATE commitments SET stale_check_sent_at = %s WHERE id = %s AND user_id = %s",
            (now, commitment_id, user_id),
        )
        self._commit()

    def list_pending_stale_checks(self, user_id: UUID) -> list[CommitmentResponse]:
        """
        Commitments we've asked about but whose reply hasn't been processed yet.

        ChatService checks this before its normal pipeline so the user's
        next message can be interpreted as an answer to the check-in.
        """
        rows = self._conn.execute(
            """
            SELECT * FROM commitments
             WHERE user_id = %s
               AND stale_check_sent_at IS NOT NULL
               AND stale_check_acknowledged_at IS NULL
             ORDER BY stale_check_sent_at ASC
            """,
            (user_id,),
        ).fetchall()
        return [self._row_to_response(row) for row in rows]

    def mark_stale_check_acknowledged(self, user_id: UUID, commitment_id: UUID) -> None:
        """
        Record that the user's reply to a pending stale check-in was
        processed (regardless of outcome), so it's not intercepted again.
        """
        now = datetime.now(UTC)
        self._conn.execute(
            "UPDATE commitments SET stale_check_acknowledged_at = %s WHERE id = %s AND user_id = %s",
            (now, commitment_id, user_id),
        )
        self._commit()

    def clear_stale_check(self, user_id: UUID, commitment_id: UUID) -> None:
        """
        Reset stale-check bookkeeping to NULL.

        Used when a recurring commitment rolls forward to its next
        occurrence (ADR-0015) — the new occurrence is a fresh instance,
        not the same dormant plan, so it deserves its own future check-in
        rather than inheriting the old one's "already asked" state.
        """
        self._conn.execute(
            """
            UPDATE commitments
               SET stale_check_sent_at = NULL, stale_check_acknowledged_at = NULL
             WHERE id = %s AND user_id = %s
            """,
            (commitment_id, user_id),
        )
        self._commit()

    @staticmethod
    def _row_to_response(row: dict) -> CommitmentResponse:
        """Convert a commitments row to a CommitmentResponse."""
        return CommitmentResponse(
            id=row["id"],
            text=row["text"],
            due_at=row["due_at"],
            status=CommitmentStatus(row["status"]),
            recurrence=Recurrence(row["recurrence"] or "none"),
            reminder_lead_minutes=row["reminder_lead_minutes"],
            reminder_phrase=row["reminder_phrase"],
            group_name=row["group_name"] or "",
            duration_minutes=row["duration_minutes"],
            focus=row["focus"],
            kind=CommitmentKind(row["kind"] or "todo"),
            due_on=row["due_on"],
            repeat_every_days=row["repeat_every_days"],
            times_done=row["times_done"],
            last_done_on=row["last_done_on"],
            must_do=bool(row.get("must_do", False)),
            stale_check_sent_at=row["stale_check_sent_at"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )
