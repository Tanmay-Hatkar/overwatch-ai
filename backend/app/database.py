"""
database.py — Postgres connection pool and schema management.

The database is Postgres (Supabase in production, ADR-0038). This module
owns the one process-wide connection pool; everything else borrows a
connection from it:

  - routes:      `conn = Depends(get_db)` — one pooled connection per request
  - background:  `with connection() as conn:` — the stale-check scheduler,
                 one-off scripts

Schema lives in the migrations/ folder as numbered SQL files. On startup
init_db() applies any unapplied migrations (see app.migrations).

Every connection:
  - returns rows as dicts (row["column_name"]), the shape repositories read
  - runs with TimeZone=UTC, so TIMESTAMPTZ values come back as UTC-aware
    datetimes and a naive datetime written to a TIMESTAMPTZ column is read
    as UTC (the same "naive = UTC" convention the services use)
  - has automatic server-side prepared statements turned off

Connect directly or through Supabase's session pooler, never the
transaction-mode pooler: migrations hold a session-level advisory lock
across transactions, so every statement must reach the same server session.
"""

import logging
from collections.abc import Generator, Iterator
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout

from app.config import settings
from app.migrations import run_migrations

logger = logging.getLogger(__name__)

# Type alias for repository and route signatures: a dict-row connection.
Connection = psycopg.Connection[dict]

_pool: ConnectionPool | None = None


class DatabaseNotConfiguredError(RuntimeError):
    """DATABASE_URL is empty, so there is nothing to connect to."""


def _configure_connection(conn: psycopg.Connection) -> None:
    """
    Prepare a brand-new pooled connection before its first use.

    Args:
        conn: The connection the pool just opened.
    """
    conn.execute("SET TIME ZONE 'UTC'")
    conn.commit()


def _build_pool(conninfo: str) -> ConnectionPool:
    """
    Create and open the connection pool, waiting for its first connection.

    Args:
        conninfo: A libpq connection string or postgresql:// URL.

    Returns:
        An open ConnectionPool.

    Raises:
        psycopg_pool.PoolTimeout: If no connection could be opened within
            settings.database_connect_timeout_seconds.
    """
    pool = ConnectionPool(
        conninfo,
        min_size=settings.database_pool_min_size,
        max_size=settings.database_pool_max_size,
        timeout=settings.database_connect_timeout_seconds,
        kwargs={"row_factory": dict_row, "prepare_threshold": None},
        configure=_configure_connection,
        # Supabase's pooler may drop a connection that sat idle; test each one
        # as it's handed out so a request never gets a dead connection.
        check=ConnectionPool.check_connection,
        name="hyperfocus",
        open=False,
    )
    try:
        pool.open(wait=True, timeout=settings.database_connect_timeout_seconds)
    except PoolTimeout:
        pool.close()
        logger.exception("Could not open a database connection (check DATABASE_URL)")
        raise
    return pool


def get_pool() -> ConnectionPool:
    """
    Return the process-wide connection pool, opening it on first use.

    Returns:
        The open ConnectionPool.

    Raises:
        DatabaseNotConfiguredError: If DATABASE_URL is empty.
        psycopg_pool.PoolTimeout: If the database can't be reached.
    """
    global _pool
    if _pool is None:
        if not settings.database_url:
            raise DatabaseNotConfiguredError(
                "DATABASE_URL is not set; point it at a Postgres database (see .env.example)"
            )
        _pool = _build_pool(settings.database_url)
    return _pool


def close_pool() -> None:
    """Close the pool and every connection in it. Safe to call when it was never opened."""
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


@contextmanager
def connection() -> Iterator[Connection]:
    """
    Borrow a pooled connection for background work or a script.

    On a clean exit any open transaction is committed; on an exception it
    is rolled back. Either way the connection goes back to the pool.

    Yields:
        An open connection.
    """
    with get_pool().connection() as conn:
        yield conn


def init_db() -> None:
    """
    Apply all pending schema migrations.

    Idempotent — safe to call on every app startup. Migration tracking
    lives in the schema_migrations table.

    Raises:
        psycopg.Error: If a migration fails. The database stays in its prior
            state because each migration runs in its own transaction.
    """
    with connection() as conn:
        run_migrations(conn)


def get_db() -> Generator[Connection, None, None]:
    """
    FastAPI dependency that yields a pooled database connection per request.

    Use in routes via `conn = Depends(get_db)`. The connection returns to
    the pool when the request completes.

    Yields:
        An open connection for the lifetime of one request.
    """
    with connection() as conn:
        yield conn
