"""
usage_repository.py — Data access for the private usage log (ADR-0035).

Owns all SQL for `usage_events`. Events arrive already validated
(models/usage.py); no rules live here.

Every method takes a user_id first and filters by it, the same
multi-tenancy boundary as the other repositories (ADR-0013): one account
can never read another's events.
"""

import json
import sqlite3
from datetime import UTC, datetime
from uuid import UUID, uuid4

from app.models.usage import UsageEventIn, UsageEventOut


class UsageRepository:
    """Data access for usage events (scoped by user_id)."""

    def __init__(self, conn: sqlite3.Connection) -> None:
        """
        Args:
            conn: An open SQLite connection. Caller owns its lifecycle.
        """
        self._conn = conn

    def insert_many(self, user_id: UUID, events: list[UsageEventIn]) -> int:
        """
        Store events, skipping any whose client id this user already stored.

        Args:
            user_id: Owner.
            events: Validated events; occurred_at must be tz-aware.

        Returns:
            How many rows were newly inserted.

        Raises:
            sqlite3.DatabaseError: If the write fails (rolled back first).
        """
        received_at = datetime.now(UTC).isoformat()
        rows = [
            (
                str(uuid4()),
                str(user_id),
                event.id,
                event.type.value,
                event.occurred_at.astimezone(UTC).isoformat(),
                json.dumps(event.properties, separators=(",", ":")),
                received_at,
            )
            for event in events
        ]
        try:
            before = self._conn.total_changes
            self._conn.executemany(
                """
                INSERT OR IGNORE INTO usage_events
                    (id, user_id, client_event_id, type, occurred_at, properties, received_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                rows,
            )
            inserted = self._conn.total_changes - before
            self._conn.commit()
        except sqlite3.DatabaseError:
            self._conn.rollback()
            raise
        return inserted

    def list_between(
        self, user_id: UUID, start: datetime, end: datetime, limit: int
    ) -> list[UsageEventOut]:
        """
        A user's events with start <= occurred_at < end, oldest first.

        Args:
            user_id: Owner.
            start: Inclusive lower bound (tz-aware).
            end: Exclusive upper bound (tz-aware).
            limit: Most rows to return.

        Returns:
            The events, in time order.
        """
        rows = self._conn.execute(
            """
            SELECT * FROM usage_events
             WHERE user_id = ? AND occurred_at >= ? AND occurred_at < ?
             ORDER BY occurred_at ASC, client_event_id ASC
             LIMIT ?
            """,
            (
                str(user_id),
                start.astimezone(UTC).isoformat(),
                end.astimezone(UTC).isoformat(),
                limit,
            ),
        ).fetchall()
        return [self._row_to_event(r) for r in rows]

    @staticmethod
    def _row_to_event(row: sqlite3.Row) -> UsageEventOut:
        """Convert a usage_events row."""
        return UsageEventOut(
            id=row["client_event_id"],
            type=row["type"],
            occurred_at=datetime.fromisoformat(row["occurred_at"]),
            received_at=datetime.fromisoformat(row["received_at"]),
            properties=json.loads(row["properties"]),
        )
