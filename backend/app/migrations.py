"""
migrations.py — Hand-rolled SQL migration runner (Postgres).

Why hand-rolled instead of Alembic:
  - We're small (a dozen tables for the foreseeable future)
  - Plain SQL files are dead simple to review
  - Alembic adds a config file, env.py, autogenerate quirks, and a
    learning curve we don't need yet

Replacing this with Alembic later is straightforward — the migration
files become alembic revisions and the `schema_migrations` table
becomes alembic's `alembic_version`.

How it works:
  - Migration files live in backend/migrations/ as NNN_<description>.sql
  - On startup, init_db() scans the folder in lexical order
  - Each unapplied migration runs in a single transaction (Postgres DDL is
    transactional, so a failed migration leaves no half-built tables)
  - The schema_migrations table records (version, applied_at)
  - A session advisory lock serializes runners, so two app instances
    starting together (a rolling deploy) can't apply the same file twice
  - Idempotent — running twice is a no-op
"""

import logging
from pathlib import Path

import psycopg

logger = logging.getLogger(__name__)

_MIGRATIONS_DIR = Path(__file__).parent.parent / "migrations"

# Arbitrary but fixed key for pg_advisory_lock: "only one migration runner
# at a time" across every process connected to the same database.
_MIGRATION_LOCK_KEY = 4_812_003_117


def _ensure_migrations_table(conn: psycopg.Connection) -> None:
    """
    Create the schema_migrations bookkeeping table if it doesn't exist.

    One row per applied migration. Lookup happens once at startup, so
    no index is needed beyond the primary key.

    Args:
        conn: An open connection.
    """
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version    TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
        """
    )
    conn.commit()


def _applied_versions(conn: psycopg.Connection) -> set[str]:
    """
    Return the set of migration versions already applied.

    Args:
        conn: An open connection.

    Returns:
        A set of version strings (e.g. {"001", "002"}).
    """
    rows = conn.execute("SELECT version FROM schema_migrations").fetchall()
    conn.commit()
    return {_first_value(row) for row in rows}


def _first_value(row: object) -> str:
    """Return the first column of a row, whether it's a dict row or a tuple row."""
    if isinstance(row, dict):
        return next(iter(row.values()))
    return row[0]  # type: ignore[index]


def _discover_migrations() -> list[tuple[str, Path]]:
    """
    Scan the migrations/ folder for SQL files in lexical order.

    A migration file is named NNN_description.sql where NNN is a
    zero-padded numeric prefix. The prefix is the "version" stored in
    schema_migrations.

    Returns:
        List of (version, path) tuples sorted by version.

    Raises:
        ValueError: If the migrations folder doesn't exist or a file
            doesn't match the expected naming pattern.
    """
    if not _MIGRATIONS_DIR.exists():
        raise ValueError(f"Migrations directory not found: {_MIGRATIONS_DIR}")

    discovered: list[tuple[str, Path]] = []
    for path in sorted(_MIGRATIONS_DIR.glob("*.sql")):
        # Filename pattern: NNN_description.sql
        prefix = path.stem.split("_", 1)[0]
        if not prefix.isdigit():
            raise ValueError(f"Migration filename must start with a numeric prefix: {path.name}")
        discovered.append((prefix, path))
    return discovered


def _apply_one(conn: psycopg.Connection, version: str, path: Path) -> None:
    """
    Run one migration file and record it, atomically.

    Args:
        conn: An open connection with no transaction in progress.
        version: The migration's numeric prefix.
        path: The SQL file.

    Raises:
        psycopg.Error: If the SQL fails (the transaction is rolled back).
        OSError: If the file can't be read.
    """
    sql = path.read_text(encoding="utf-8")
    with conn.transaction():
        # No parameters, so psycopg sends the whole file as one simple
        # query: multiple statements are allowed.
        conn.execute(sql)
        conn.execute("INSERT INTO schema_migrations (version) VALUES (%s)", (version,))


def run_migrations(conn: psycopg.Connection) -> list[str]:
    """
    Apply any unapplied migrations to the database in order.

    Each migration runs in a transaction — if it fails, the database
    rolls back and the version is NOT recorded, so a re-run will try
    again. Migrations after a failed one do NOT run.

    Args:
        conn: An open connection with no transaction in progress.

    Returns:
        List of version strings that were applied in this call. Empty
        list means the database was already up to date.

    Raises:
        psycopg.Error: If a migration SQL file fails to execute.
    """
    conn.execute("SELECT pg_advisory_lock(%s)", (_MIGRATION_LOCK_KEY,))
    conn.commit()
    try:
        _ensure_migrations_table(conn)
        applied = _applied_versions(conn)
        pending = [(v, p) for v, p in _discover_migrations() if v not in applied]
        if not pending:
            logger.debug("No pending migrations")
            return []

        applied_now: list[str] = []
        for version, path in pending:
            logger.info("Applying migration %s (%s)", version, path.name)
            try:
                _apply_one(conn, version, path)
            except psycopg.Error:
                logger.exception("Migration %s FAILED — rolled back", version)
                raise
            applied_now.append(version)
            logger.info("Migration %s applied successfully", version)
        return applied_now
    finally:
        conn.rollback()
        conn.execute("SELECT pg_advisory_unlock(%s)", (_MIGRATION_LOCK_KEY,))
        conn.commit()
