"""
briefing_repository.py — Data access for cached Briefings.

One row per (user_id, date) — the composite uniqueness enforced by the
schema (migration 004). Upserts on save so writing twice for the same
user+date overwrites instead of erroring.
"""

from datetime import date
from uuid import UUID, uuid4

from app.database import Connection
from app.models.briefing import BriefingResponse


class BriefingRepository:
    """Data access for cached briefings (scoped by user_id)."""

    def __init__(self, conn: Connection) -> None:
        self._conn = conn

    def get_for_date(self, user_id: UUID, day: date) -> BriefingResponse | None:
        """Return this user's cached briefing for the date, or None."""
        row = self._conn.execute(
            "SELECT * FROM briefings WHERE user_id = %s AND date = %s",
            (user_id, day),
        ).fetchone()
        return self._row_to_response(row) if row is not None else None

    def save(self, user_id: UUID, briefing: BriefingResponse, day: date) -> BriefingResponse:
        """Upsert a briefing for this user + date."""
        self._conn.execute(
            """
            INSERT INTO briefings (id, user_id, date, content, today_count, overdue_count, generated_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT(user_id, date) DO UPDATE SET
                content       = excluded.content,
                today_count   = excluded.today_count,
                overdue_count = excluded.overdue_count,
                generated_at  = excluded.generated_at
            """,
            (
                uuid4(),
                user_id,
                day,
                briefing.content,
                briefing.today_count,
                briefing.overdue_count,
                briefing.generated_at,
            ),
        )
        self._conn.commit()
        result = self.get_for_date(user_id, day)
        assert result is not None, "Just-upserted briefing unexpectedly missing"
        return result

    @staticmethod
    def _row_to_response(row: dict) -> BriefingResponse:
        """Convert a row to a BriefingResponse. Always cached=True."""
        return BriefingResponse(
            content=row["content"],
            today_count=row["today_count"],
            overdue_count=row["overdue_count"],
            generated_at=row["generated_at"],
            cached=True,
        )
