"""
conversation_repository.py — Data access for per-user chat history.

Persists conversation turns so a user's chat context lives server-side
(survives device switches + cleared browsers) instead of only in
localStorage. The chat service appends each turn and loads the recent
tail to build prompt context.

All methods are scoped by user_id — one user can never read another's
conversation.
"""

from datetime import UTC, datetime
from uuid import UUID, uuid4

import psycopg

from app.database import Connection
from app.models.chat import ChatTurn


class ConversationRepository:
    """Data access for the conversation_turns table (scoped by user_id)."""

    def __init__(self, conn: Connection) -> None:
        self._conn = conn

    def append(self, user_id: UUID, role: str, content: str) -> None:
        """
        Append one turn (a single user or assistant message).

        Args:
            user_id: Owner of the conversation.
            role: 'user' or 'assistant'.
            content: The message text.

        Raises:
            psycopg.Error: If the write fails (rolled back first).
        """
        try:
            self._conn.execute(
                """
                INSERT INTO conversation_turns (id, user_id, role, content, created_at)
                VALUES (%s, %s, %s, %s, %s)
                """,
                (uuid4(), user_id, role, content, datetime.now(UTC)),
            )
            self._conn.commit()
        except psycopg.Error:
            # Leave the connection usable for the caller's next statement
            # (the stale-check scheduler carries on after a failed append).
            self._conn.rollback()
            raise

    def recent(self, user_id: UUID, limit: int = 10) -> list[ChatTurn]:
        """
        Return the user's most recent `limit` turns in chronological order
        (oldest first), ready to feed the prompt as conversation context.

        We select the newest `limit` by insertion order (seq is an identity
        column, so it's a stable order even within the same timestamp),
        then reverse to chronological order.
        """
        rows = self._conn.execute(
            """
            SELECT role, content FROM (
                SELECT role, content, seq
                  FROM conversation_turns
                 WHERE user_id = %s
                 ORDER BY seq DESC
                 LIMIT %s
            ) AS newest
            ORDER BY seq ASC
            """,
            (user_id, limit),
        ).fetchall()
        return [ChatTurn(role=row["role"], content=row["content"]) for row in rows]

    def clear(self, user_id: UUID) -> int:
        """
        Delete all of a user's conversation turns. Returns the number removed.
        """
        cursor = self._conn.execute(
            "DELETE FROM conversation_turns WHERE user_id = %s",
            (user_id,),
        )
        self._conn.commit()
        return cursor.rowcount
