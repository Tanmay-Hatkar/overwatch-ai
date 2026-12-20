"""
usage_repository.py — Data access for the private usage log (ADR-0036).

Owns all SQL for `usage_events`. Events arrive already validated
(models/usage.py); no rules live here.

Every method takes a user_id first and filters by it, the same
multi-tenancy boundary as the other repositories (ADR-0013): one account
can never read another's events.
"""

from datetime import UTC, datetime
from uuid import UUID, uuid4

import psycopg
from psycopg.types.json import Jsonb

from app.database import Connection
from app.models.usage import UsageEventIn, UsageEventOut


class UsageRepository:
    """Data access for usage events (scoped by user_id)."""

    def __init__(self, conn: Connection) -> None:
        """
        Args:
            conn: An open database connection. Caller owns its lifecycle.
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
            psycopg.Error: If the write fails (rolled back first).
        """
        if not events:
            return 0
        received_at = datetime.now(UTC)
        rows = [
            (
                uuid4(),
                user_id,
                event.id,
                event.type.value,
                event.occurred_at,
                Jsonb(event.properties),
                received_at,
            )
            for event in events
        ]
        # One multi-row INSERT: a single round trip however big the batch.
        # RETURNING lists only rows actually inserted (conflicts are skipped).
        placeholders = ", ".join(["(%s, %s, %s, %s, %s, %s, %s)"] * len(rows))
        params = [value for row in rows for value in row]
        try:
            inserted = self._conn.execute(
                f"""
                INSERT INTO usage_events
                    (id, user_id, client_event_id, type, occurred_at, properties, received_at)
                VALUES {placeholders}
                ON CONFLICT (user_id, client_event_id) DO NOTHING
                RETURNING id
                """,
                params,
            ).fetchall()
            self._conn.commit()
        except psycopg.Error:
            self._conn.rollback()
            raise
        return len(inserted)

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
             WHERE user_id = %s AND occurred_at >= %s AND occurred_at < %s
             ORDER BY occurred_at ASC, client_event_id ASC
             LIMIT %s
            """,
            (user_id, start, end, limit),
        ).fetchall()
        return [self._row_to_event(r) for r in rows]

    @staticmethod
    def _row_to_event(row: dict) -> UsageEventOut:
        """Convert a usage_events row."""
        return UsageEventOut(
            id=row["client_event_id"],
            type=row["type"],
            occurred_at=row["occurred_at"],
            received_at=row["received_at"],
            properties=row["properties"],
        )
