"""
copy_sqlite_to_postgres.py — One-shot copy of the old SQLite database into Postgres (ADR-0038).

Reads a SQLite file (opened read-only; it is never modified) and writes
every row into the Postgres database at DATABASE_URL, keeping every id and
relationship. It first applies the migrations, so an empty database works.

Idempotent: each row is upserted by its primary key, so re-running copies
what changed since the last run. With --mirror it also deletes Postgres rows
that are no longer in the SQLite file, making Postgres an exact copy. Use
--mirror only before the server switches to Postgres: afterwards Postgres
holds rows SQLite never saw, and --mirror would delete them.

Everything happens in one transaction. After copying, every table is
verified (row counts, and every SQLite id present in Postgres); on any
mismatch the transaction is rolled back and nothing changes.

Run from backend/:
    DATABASE_URL=postgresql://... python scripts/copy_sqlite_to_postgres.py /path/to/overwatch.db
    DATABASE_URL=postgresql://... python scripts/copy_sqlite_to_postgres.py --mirror /path/to/overwatch.db
    ... --dry-run   (copy and verify, then roll back)

Prints table names and row counts only, never row contents.
"""

import argparse
import json
import logging
import sqlite3
import sys
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg
from psycopg.rows import tuple_row
from psycopg.types.json import Jsonb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import settings  # noqa: E402
from app.migrations import run_migrations  # noqa: E402

logger = logging.getLogger("copy_sqlite_to_postgres")

# The SQLite schema version this script understands (its last migration).
EXPECTED_SQLITE_VERSION = "016"


def _uuid(value: str | None) -> UUID | None:
    """SQLite stored ids as text; Postgres stores UUID."""
    return UUID(value) if value is not None else None


def _instant(value: str | None) -> datetime | None:
    """ISO-8601 text -> aware datetime. A naive value was written as UTC."""
    if value is None:
        return None
    parsed = datetime.fromisoformat(value)
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _day(value: str | None) -> date | None:
    """YYYY-MM-DD text -> date."""
    return date.fromisoformat(value) if value is not None else None


def _flag(value: int | None) -> bool:
    """SQLite 0/1 -> boolean."""
    return bool(value)


def _json(value: str | None) -> Jsonb:
    """JSON text -> JSONB."""
    return Jsonb(json.loads(value) if value else {})


def _same(value: Any) -> Any:
    """Columns whose value carries over unchanged."""
    return value


@dataclass(frozen=True)
class TableSpec:
    """How to copy one table: its key and a converter per column."""

    name: str
    key: str
    columns: dict[str, Callable[[Any], Any]]
    # Source column to read into each target column, when the names differ.
    source: dict[str, str] | None = None


# Parents before children, so foreign keys hold at every step.
TABLES: list[TableSpec] = [
    TableSpec(
        "users",
        "id",
        {
            "id": _uuid,
            "google_id": _same,
            "email": _same,
            "name": _same,
            "picture": _same,
            "created_at": _instant,
            "last_login_at": _instant,
        },
    ),
    TableSpec(
        "google_calendar_tokens",
        "user_id",
        {
            "user_id": _uuid,
            "access_token": _same,
            "refresh_token": _same,
            "token_uri": _same,
            "client_id": _same,
            "client_secret": _same,
            "scopes": _same,
            "expiry": _same,
            "created_at": _instant,
            "updated_at": _instant,
        },
    ),
    TableSpec(
        "commitments",
        "id",
        {
            "id": _uuid,
            "user_id": _uuid,
            "text": _same,
            "due_at": _instant,
            "status": _same,
            "recurrence": _same,
            "reminder_lead_minutes": _same,
            "group_name": _same,
            "stale_check_sent_at": _instant,
            "stale_check_acknowledged_at": _instant,
            "reminder_phrase": _same,
            "duration_minutes": _same,
            "focus": _flag,
            "created_at": _instant,
            "updated_at": _instant,
        },
    ),
    TableSpec(
        "briefings",
        "id",
        {
            "id": _uuid,
            "user_id": _uuid,
            "date": _day,
            "content": _same,
            "today_count": _same,
            "overdue_count": _same,
            "generated_at": _instant,
        },
    ),
    TableSpec(
        "reflections",
        "id",
        {
            "id": _uuid,
            "user_id": _uuid,
            "date": _day,
            "content": _same,
            "done_count": _same,
            "open_count": _same,
            "abandoned_count": _same,
            "generated_at": _instant,
        },
    ),
    TableSpec(
        "conversation_turns",
        "id",
        {
            "id": _uuid,
            "seq": _same,
            "user_id": _uuid,
            "role": _same,
            "content": _same,
            "created_at": _instant,
        },
        # SQLite's rowid was the insertion order; it becomes seq.
        source={"seq": "rowid"},
    ),
    TableSpec(
        "goals",
        "id",
        {
            "id": _uuid,
            "user_id": _uuid,
            "text": _same,
            "target_count": _same,
            "status": _same,
            "decision": _same,
            "decision_week": _day,
            "created_at": _instant,
            "updated_at": _instant,
        },
    ),
    TableSpec(
        "goal_logs",
        "id",
        {
            "id": _uuid,
            "goal_id": _uuid,
            "user_id": _uuid,
            "amount": _same,
            "logged_at": _instant,
        },
    ),
    TableSpec(
        "distraction_targets",
        "id",
        {
            "id": _uuid,
            "user_id": _uuid,
            "kind": _same,
            "value": _same,
            "created_at": _instant,
        },
    ),
    TableSpec(
        "focus_events",
        "id",
        {
            "id": _uuid,
            "user_id": _uuid,
            "commitment_id": _uuid,
            "outcome": _same,
            "occurred_at": _instant,
            "created_at": _instant,
        },
    ),
    TableSpec(
        "usage_events",
        "id",
        {
            "id": _uuid,
            "user_id": _uuid,
            "client_event_id": _same,
            "type": _same,
            "occurred_at": _instant,
            "properties": _json,
            "received_at": _instant,
        },
    ),
]


class CopyVerificationError(RuntimeError):
    """Postgres doesn't match the SQLite source after the copy."""


def open_sqlite_read_only(path: Path) -> sqlite3.Connection:
    """
    Open the SQLite file without any write access.

    Args:
        path: The .db file.

    Returns:
        A read-only connection with dict-like rows.

    Raises:
        FileNotFoundError: If the file doesn't exist.
        ValueError: If its schema isn't at the expected migration.
    """
    if not path.is_file():
        raise FileNotFoundError(path)
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    version = conn.execute("SELECT MAX(version) FROM schema_migrations").fetchone()[0]
    if version != EXPECTED_SQLITE_VERSION:
        conn.close()
        raise ValueError(
            f"SQLite schema is at migration {version}, expected {EXPECTED_SQLITE_VERSION}"
        )
    return conn


def read_rows(source: sqlite3.Connection, spec: TableSpec) -> list[tuple]:
    """
    Read and convert every row of one table, in insertion order.

    Args:
        source: The SQLite connection.
        spec: The table to read.

    Returns:
        Tuples in the order of spec.columns, converted to Postgres types.
    """
    renames = spec.source or {}
    select = ", ".join(f"{renames.get(col, col)} AS {col}" for col in spec.columns)
    rows = source.execute(f"SELECT {select} FROM {spec.name} ORDER BY rowid").fetchall()
    return [tuple(convert(row[col]) for col, convert in spec.columns.items()) for row in rows]


def delete_missing(target: psycopg.Connection, spec: TableSpec, keys: list[UUID]) -> int:
    """
    Delete Postgres rows whose key isn't among the source keys (--mirror).

    Args:
        target: The Postgres connection (inside the copy transaction).
        spec: The table.
        keys: Every key present in SQLite.

    Returns:
        How many rows were deleted.
    """
    cursor = target.execute(
        f"DELETE FROM {spec.name} WHERE NOT ({spec.key} = ANY(%s))",
        (keys,),
    )
    return cursor.rowcount


def upsert_rows(target: psycopg.Connection, spec: TableSpec, rows: list[tuple]) -> None:
    """
    Insert rows, overwriting any existing row with the same key.

    Args:
        target: The Postgres connection (inside the copy transaction).
        spec: The table.
        rows: Converted rows from read_rows().
    """
    if not rows:
        return
    columns = list(spec.columns)
    updates = ", ".join(f"{col} = EXCLUDED.{col}" for col in columns if col != spec.key)
    with target.cursor() as cursor:
        cursor.executemany(
            f"""
            INSERT INTO {spec.name} ({", ".join(columns)})
            VALUES ({", ".join(["%s"] * len(columns))})
            ON CONFLICT ({spec.key}) DO UPDATE SET {updates}
            """,
            rows,
        )


def advance_conversation_seq(target: psycopg.Connection) -> None:
    """Move seq's identity past the copied rowids so new turns sort after them."""
    target.execute(
        """
        SELECT setval(
            pg_get_serial_sequence('conversation_turns', 'seq'),
            GREATEST((SELECT COALESCE(MAX(seq), 0) FROM conversation_turns), 1),
            (SELECT COUNT(*) > 0 FROM conversation_turns)
        )
        """
    )


def verify_table(
    target: psycopg.Connection, spec: TableSpec, keys: list[UUID], mirror: bool
) -> tuple[int, int]:
    """
    Check one copied table against its source keys.

    Args:
        target: The Postgres connection.
        spec: The table.
        keys: Every key present in SQLite.
        mirror: Whether Postgres must hold exactly these rows (no extras).

    Returns:
        (source rows, Postgres rows).

    Raises:
        CopyVerificationError: If a source row is missing, or (mirror) counts differ.
    """
    with target.cursor(row_factory=tuple_row) as cursor:
        total = cursor.execute(f"SELECT COUNT(*) FROM {spec.name}").fetchone()[0]
        present = cursor.execute(
            f"SELECT COUNT(*) FROM {spec.name} WHERE {spec.key} = ANY(%s)", (keys,)
        ).fetchone()[0]
    if present != len(keys):
        raise CopyVerificationError(
            f"{spec.name}: {len(keys) - present} source rows missing in Postgres"
        )
    if mirror and total != len(keys):
        raise CopyVerificationError(f"{spec.name}: {total} rows in Postgres, {len(keys)} in SQLite")
    return len(keys), total


def copy_all(
    source: sqlite3.Connection, target: psycopg.Connection, mirror: bool
) -> list[tuple[str, int, int]]:
    """
    Copy and verify every table inside the caller's transaction.

    Args:
        source: Read-only SQLite connection.
        target: Postgres connection with a transaction open.
        mirror: Also delete Postgres rows that SQLite no longer has.

    Returns:
        (table, SQLite rows, Postgres rows) per table.

    Raises:
        CopyVerificationError: If any table doesn't match.
    """
    data = {spec.name: read_rows(source, spec) for spec in TABLES}
    key_index = {spec.name: list(spec.columns).index(spec.key) for spec in TABLES}
    keys = {name: [row[key_index[name]] for row in rows] for name, rows in data.items()}
    if mirror:
        # Children first, so deleting a parent never trips a foreign key.
        for spec in reversed(TABLES):
            removed = delete_missing(target, spec, keys[spec.name])
            if removed:
                logger.info("%s: deleted %d rows no longer in SQLite", spec.name, removed)
    for spec in TABLES:
        upsert_rows(target, spec, data[spec.name])
    advance_conversation_seq(target)
    return [(spec.name, *verify_table(target, spec, keys[spec.name], mirror)) for spec in TABLES]


def run(sqlite_path: Path, database_url: str, mirror: bool, dry_run: bool) -> int:
    """
    Apply migrations, copy, verify, and commit (or roll back on --dry-run).

    Args:
        sqlite_path: The SQLite file to read.
        database_url: The Postgres URL to write.
        mirror: Delete Postgres rows SQLite no longer has.
        dry_run: Roll back instead of committing.

    Returns:
        Process exit code: 0 on success, 1 on failure.
    """
    try:
        source = open_sqlite_read_only(sqlite_path)
    except (OSError, ValueError, sqlite3.Error):
        logger.exception("Cannot read the SQLite file")
        return 1
    try:
        with psycopg.connect(database_url) as target:
            target.execute("SET TIME ZONE 'UTC'")
            target.commit()
            run_migrations(target)
            with target.transaction(force_rollback=dry_run):
                results = copy_all(source, target, mirror)
    except (psycopg.Error, CopyVerificationError):
        logger.exception("Copy failed; nothing was changed")
        return 1
    finally:
        source.close()
    for name, source_rows, target_rows in results:
        logger.info("%-24s sqlite=%-6d postgres=%d", name, source_rows, target_rows)
    logger.info("Rolled back (--dry-run)." if dry_run else "Committed.")
    return 0


def main() -> int:
    """Parse arguments and run the copy."""
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("sqlite_path", type=Path, help="The SQLite .db file to copy from")
    parser.add_argument(
        "--mirror",
        action="store_true",
        help="Also delete Postgres rows the SQLite file no longer has (before cutover only)",
    )
    parser.add_argument("--dry-run", action="store_true", help="Copy and verify, then roll back")
    args = parser.parse_args()
    if not settings.database_url:
        logger.error("DATABASE_URL is not set")
        return 1
    return run(args.sqlite_path, settings.database_url, args.mirror, args.dry_run)


if __name__ == "__main__":
    sys.exit(main())
