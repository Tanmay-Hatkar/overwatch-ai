"""
reflection_repository.py — Data access for cached evening Reflections.

One row per (user_id, date) — the composite uniqueness enforced by the
schema (migration 010). Upserts on save so writing twice for the same
user+date overwrites instead of erroring. Mirrors briefing_repository.py.
"""

from datetime import date
from uuid import UUID, uuid4

from app.database import Connection
from app.models.reflection import ReflectionResponse


class ReflectionRepository:
    """Data access for cached evening reflections (scoped by user_id)."""

    def __init__(self, conn: Connection) -> None:
        self._conn = conn

    def get_for_date(self, user_id: UUID, day: date) -> ReflectionResponse | None:
        """Return this user's cached reflection for the date, or None."""
        row = self._conn.execute(
            "SELECT * FROM reflections WHERE user_id = %s AND date = %s",
            (user_id, day),
        ).fetchone()
        return self._row_to_response(row) if row is not None else None

    def save(self, user_id: UUID, reflection: ReflectionResponse, day: date) -> ReflectionResponse:
        """Upsert a reflection for this user + date."""
        self._conn.execute(
            """
            INSERT INTO reflections
                (id, user_id, date, content, done_count, open_count, abandoned_count, generated_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT(user_id, date) DO UPDATE SET
                content         = excluded.content,
                done_count      = excluded.done_count,
                open_count      = excluded.open_count,
                abandoned_count = excluded.abandoned_count,
                generated_at    = excluded.generated_at
            """,
            (
                uuid4(),
                user_id,
                day,
                reflection.content,
                reflection.done_count,
                reflection.open_count,
                reflection.abandoned_count,
                reflection.generated_at,
            ),
        )
        self._conn.commit()
        result = self.get_for_date(user_id, day)
        assert result is not None, "Just-upserted reflection unexpectedly missing"
        return result

    @staticmethod
    def _row_to_response(row: dict) -> ReflectionResponse:
        """Convert a row to a ReflectionResponse. Always cached=True."""
        return ReflectionResponse(
            content=row["content"],
            done_count=row["done_count"],
            open_count=row["open_count"],
            abandoned_count=row["abandoned_count"],
            generated_at=row["generated_at"],
            cached=True,
        )
