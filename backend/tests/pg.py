"""
pg.py — Postgres plumbing shared by the test suite and the eval harness.

Tests run against a real Postgres (ADR-0038) so they exercise the same SQL
dialect production runs. The database comes from TEST_DATABASE_URL:

  - CI: a postgres service container (see .github/workflows/ci.yml)
  - locally: any Postgres 15+ you can reach, e.g.
      docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres \\
          -e POSTGRES_DB=hyperfocus_test postgres:16

The schema is rebuilt from the real migrations once per run; between tests
every table is truncated. Because the rebuild drops the whole public
schema, the URL's database name must contain "test" — a guard against
pointing the suite at a real database by mistake.
"""

import os
from urllib.parse import urlparse
from uuid import UUID, uuid4

import psycopg
from psycopg.rows import dict_row

from app.database import Connection
from app.migrations import run_migrations

DEFAULT_TEST_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/hyperfocus_test"


class UnsafeTestDatabaseError(RuntimeError):
    """TEST_DATABASE_URL names a database that doesn't look like a test database."""


def database_url() -> str:
    """
    Return the test database URL, refusing anything not named like a test DB.

    Returns:
        The postgresql:// URL from TEST_DATABASE_URL (or the default).

    Raises:
        UnsafeTestDatabaseError: If the database name lacks "test".
    """
    url = os.environ.get("TEST_DATABASE_URL", DEFAULT_TEST_DATABASE_URL)
    name = urlparse(url).path.lstrip("/")
    if "test" not in name:
        raise UnsafeTestDatabaseError(
            f"TEST_DATABASE_URL database {name!r} must contain 'test': the suite drops its schema"
        )
    return url


def connect() -> Connection:
    """
    Open a dict-row connection to the test database, in UTC.

    Returns:
        An open connection (caller closes it).
    """
    conn = psycopg.connect(database_url(), row_factory=dict_row)
    conn.execute("SET TIME ZONE 'UTC'")
    conn.commit()
    return conn


def rebuild_schema() -> None:
    """Drop everything in the test database and apply every migration from scratch."""
    with connect() as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
        conn.commit()
        run_migrations(conn)


def truncate_all(conn: Connection) -> None:
    """
    Empty every app table (the migration ledger stays).

    Args:
        conn: An open connection to the test database.
    """
    rows = conn.execute(
        "SELECT tablename FROM pg_tables "
        "WHERE schemaname = 'public' AND tablename <> 'schema_migrations'"
    ).fetchall()
    tables = ", ".join(f'"{row["tablename"]}"' for row in rows)
    if tables:
        conn.execute(f"TRUNCATE {tables} RESTART IDENTITY CASCADE")
    conn.commit()


def insert_user(conn: Connection, user_id: UUID | None = None) -> UUID:
    """
    Insert a bare user row and return its id.

    Every user-owned table has a foreign key to users, so a test that makes
    rows for some user id needs that user to exist first.

    Args:
        conn: An open connection.
        user_id: The id to use (a fresh one when None).

    Returns:
        The user's id.
    """
    user_id = user_id or uuid4()
    conn.execute(
        """
        INSERT INTO users (id, google_id, email, name, picture, created_at, last_login_at)
        VALUES (%s, %s, %s, 'Test', NULL, now(), now())
        """,
        (user_id, f"g-{user_id}", f"{user_id}@example.com"),
    )
    conn.commit()
    return user_id
