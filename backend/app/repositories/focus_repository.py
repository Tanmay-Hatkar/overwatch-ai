"""
focus_repository.py — Data access for focus rules (ADR-0029).

Owns all SQL for `distraction_targets` and `focus_events`. Values arrive
already validated and normalized (models/focus.py); no rules live here.

Every method takes a user_id first and filters by it, same multi-tenancy
boundary as CommitmentRepository (ADR-0013).
"""

import sqlite3
from datetime import UTC, datetime
from uuid import UUID, uuid4

from app.models.focus import (
    DistractionKind,
    DistractionTargetResponse,
    FocusEventResponse,
    FocusOutcome,
)


class DuplicateTargetError(Exception):
    """The user already has a target with this kind and value."""


class FocusRepository:
    """Data access for distraction targets and focus events (scoped by user_id)."""

    def __init__(self, conn: sqlite3.Connection) -> None:
        """
        Args:
            conn: An open SQLite connection. Caller owns its lifecycle.
        """
        self._conn = conn

    # ------------------------------------------------------------------
    # Distraction targets
    # ------------------------------------------------------------------

    def create_target(
        self, user_id: UUID, kind: DistractionKind, value: str
    ) -> DistractionTargetResponse:
        """
        Insert a distraction target.

        Args:
            user_id: Owner.
            kind: Target kind.
            value: Normalized value.

        Returns:
            The stored target.

        Raises:
            DuplicateTargetError: If (user, kind, value) already exists.
        """
        new_id = str(uuid4())
        try:
            self._conn.execute(
                """
                INSERT INTO distraction_targets (id, user_id, kind, value, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (new_id, str(user_id), kind.value, value, datetime.now(UTC).isoformat()),
            )
        except sqlite3.IntegrityError as exc:
            self._conn.rollback()
            raise DuplicateTargetError(f"{kind.value} {value!r} already exists") from exc
        self._conn.commit()
        created = self.get_target(user_id, UUID(new_id))
        assert created is not None, "Just-inserted target unexpectedly missing"
        return created

    def get_target(self, user_id: UUID, target_id: UUID) -> DistractionTargetResponse | None:
        """Fetch one target, or None if it isn't this user's."""
        row = self._conn.execute(
            "SELECT * FROM distraction_targets WHERE id = ? AND user_id = ?",
            (str(target_id), str(user_id)),
        ).fetchone()
        return self._row_to_target(row) if row is not None else None

    def list_targets(self, user_id: UUID) -> list[DistractionTargetResponse]:
        """A user's targets, grouped by kind then alphabetical by value."""
        rows = self._conn.execute(
            "SELECT * FROM distraction_targets WHERE user_id = ? ORDER BY kind, value",
            (str(user_id),),
        ).fetchall()
        return [self._row_to_target(r) for r in rows]

    def count_targets(self, user_id: UUID) -> int:
        """How many targets the user has."""
        row = self._conn.execute(
            "SELECT COUNT(*) AS n FROM distraction_targets WHERE user_id = ?",
            (str(user_id),),
        ).fetchone()
        return int(row["n"])

    def delete_target(self, user_id: UUID, target_id: UUID) -> bool:
        """Hard-delete a target. Returns True if a row went."""
        cursor = self._conn.execute(
            "DELETE FROM distraction_targets WHERE id = ? AND user_id = ?",
            (str(target_id), str(user_id)),
        )
        self._conn.commit()
        return cursor.rowcount > 0

    # ------------------------------------------------------------------
    # Focus events
    # ------------------------------------------------------------------

    def create_event(
        self, user_id: UUID, block_id: UUID, outcome: FocusOutcome, occurred_at: datetime
    ) -> FocusEventResponse:
        """
        Record what the user did about a nudge during a guarded block.

        Args:
            user_id: Owner.
            block_id: The guarded commitment's id (caller checked ownership).
            outcome: The user's choice.
            occurred_at: When they chose it (UTC-aware).

        Returns:
            The stored event.
        """
        new_id = str(uuid4())
        self._conn.execute(
            """
            INSERT INTO focus_events (id, user_id, commitment_id, outcome, occurred_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                new_id,
                str(user_id),
                str(block_id),
                outcome.value,
                occurred_at.astimezone(UTC).isoformat(),
                datetime.now(UTC).isoformat(),
            ),
        )
        self._conn.commit()
        row = self._conn.execute("SELECT * FROM focus_events WHERE id = ?", (new_id,)).fetchone()
        return self._row_to_event(row)

    def list_events(self, user_id: UUID, block_id: UUID) -> list[FocusEventResponse]:
        """A block's events, oldest first."""
        rows = self._conn.execute(
            """
            SELECT * FROM focus_events
             WHERE user_id = ? AND commitment_id = ?
             ORDER BY occurred_at ASC
            """,
            (str(user_id), str(block_id)),
        ).fetchall()
        return [self._row_to_event(r) for r in rows]

    # ------------------------------------------------------------------
    # Row conversion
    # ------------------------------------------------------------------

    @staticmethod
    def _row_to_target(row: sqlite3.Row) -> DistractionTargetResponse:
        """Convert a distraction_targets row."""
        return DistractionTargetResponse(
            id=UUID(row["id"]),
            kind=DistractionKind(row["kind"]),
            value=row["value"],
            created_at=datetime.fromisoformat(row["created_at"]),
        )

    @staticmethod
    def _row_to_event(row: sqlite3.Row) -> FocusEventResponse:
        """Convert a focus_events row."""
        return FocusEventResponse(
            id=UUID(row["id"]),
            block_id=UUID(row["commitment_id"]),
            outcome=FocusOutcome(row["outcome"]),
            occurred_at=datetime.fromisoformat(row["occurred_at"]),
            created_at=datetime.fromisoformat(row["created_at"]),
        )
