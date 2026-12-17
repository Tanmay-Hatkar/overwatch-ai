"""
test_database.py — Unit tests for the Postgres pool and the migration runner.

The pool tests point app.database at the test database (TEST_DATABASE_URL)
by patching settings.database_url, then close the pool again so no other
test inherits it.
"""

from collections.abc import Generator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC
from pathlib import Path
from unittest.mock import patch

import psycopg
import pytest
from psycopg_pool import PoolTimeout

from app import database
from app.config import settings
from app.migrations import _MIGRATION_LOCK_KEY, _discover_migrations, run_migrations
from tests import pg


@pytest.fixture
def test_pool(_schema: None) -> Generator[None, None, None]:
    """Route app.database at the test database for one test, then close the pool."""
    database.close_pool()
    with patch.object(settings, "database_url", pg.database_url()):
        yield
    database.close_pool()


def test_get_pool_without_database_url_raises() -> None:
    """An empty DATABASE_URL fails loudly instead of connecting somewhere unexpected."""
    database.close_pool()
    with (
        patch.object(settings, "database_url", ""),
        pytest.raises(database.DatabaseNotConfiguredError),
    ):
        database.get_pool()


def test_pooled_connections_run_in_utc_and_return_dict_rows(test_pool: None) -> None:
    with database.connection() as conn:
        row = conn.execute("SELECT current_setting('TimeZone') AS tz, now() AS ts").fetchone()
    assert row["tz"] == "UTC"
    assert row["ts"].tzinfo is not None
    assert row["ts"].utcoffset() == UTC.utcoffset(None)


def test_get_db_yields_a_connection_usable_from_another_thread(test_pool: None) -> None:
    """FastAPI may run a dependency's setup and teardown on different worker threads."""
    gen = database.get_db()
    conn = next(gen)

    def use_from_other_thread() -> int:
        return conn.execute("SELECT 1 AS one").fetchone()["one"]

    with ThreadPoolExecutor(max_workers=1) as pool:
        assert pool.submit(use_from_other_thread).result() == 1
    with pytest.raises(StopIteration):
        next(gen)


def test_get_pool_reuses_one_pool(test_pool: None) -> None:
    assert database.get_pool() is database.get_pool()


def test_init_db_on_a_migrated_database_is_a_no_op(test_pool: None) -> None:
    database.init_db()  # every migration already applied by the session fixture
    with database.connection() as conn:
        versions = {
            r["version"] for r in conn.execute("SELECT version FROM schema_migrations").fetchall()
        }
    assert versions == {v for v, _ in _discover_migrations()}


def test_close_pool_is_safe_when_never_opened() -> None:
    database.close_pool()
    database.close_pool()


def test_run_migrations_returns_nothing_when_up_to_date(db_connection) -> None:
    assert run_migrations(db_connection) == []


def test_failed_migration_rolls_back_and_is_not_recorded(db_connection, tmp_path: Path) -> None:
    """A broken file leaves no partial DDL behind and stays pending for the next run."""
    (tmp_path / "998_good.sql").write_text("CREATE TABLE zz_partial (id INT);", encoding="utf-8")
    (tmp_path / "999_bad.sql").write_text(
        "CREATE TABLE zz_never (id INT); SELECT * FROM no_such_table;", encoding="utf-8"
    )
    try:
        with (
            patch("app.migrations._MIGRATIONS_DIR", tmp_path),
            pytest.raises(psycopg.errors.UndefinedTable),
        ):
            run_migrations(db_connection)
        db_connection.rollback()
        exists = db_connection.execute(
            "SELECT to_regclass('zz_never') AS never, to_regclass('zz_partial') AS partial"
        ).fetchone()
        recorded = db_connection.execute(
            "SELECT version FROM schema_migrations WHERE version IN ('998', '999') ORDER BY 1"
        ).fetchall()
        assert exists["never"] is None
        assert exists["partial"] is not None  # 998 succeeded on its own
        assert [r["version"] for r in recorded] == ["998"]
    finally:
        db_connection.rollback()
        db_connection.execute("DROP TABLE IF EXISTS zz_partial")
        db_connection.execute("DELETE FROM schema_migrations WHERE version IN ('998', '999')")
        db_connection.commit()


def test_bookkeeping_error_surfaces_and_releases_the_lock(db_connection) -> None:
    """A failed bookkeeping query is reported as itself, and the migration lock is freed."""

    def _broken_applied_versions(conn: psycopg.Connection) -> set[str]:
        conn.execute("SELECT version FROM no_such_table")
        return set()

    with (
        patch("app.migrations._applied_versions", _broken_applied_versions),
        pytest.raises(psycopg.errors.UndefinedTable),
    ):
        run_migrations(db_connection)

    with pg.connect() as other:
        acquired = other.execute(
            "SELECT pg_try_advisory_lock(%s) AS ok", (_MIGRATION_LOCK_KEY,)
        ).fetchone()
        other.execute("SELECT pg_advisory_unlock(%s)", (_MIGRATION_LOCK_KEY,))
    assert acquired["ok"] is True


def test_migration_filenames_need_a_numeric_prefix(tmp_path: Path) -> None:
    (tmp_path / "abc_bad.sql").write_text("SELECT 1;", encoding="utf-8")
    with patch("app.migrations._MIGRATIONS_DIR", tmp_path), pytest.raises(ValueError):
        _discover_migrations()


def test_missing_migrations_dir_raises(tmp_path: Path) -> None:
    with patch("app.migrations._MIGRATIONS_DIR", tmp_path / "nope"), pytest.raises(ValueError):
        _discover_migrations()


def test_app_tables_have_row_level_security(db_connection) -> None:
    """Supabase's public API must not read app tables (migration 017)."""
    rows = db_connection.execute(
        """
        SELECT c.relname, c.relrowsecurity
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r'
        """
    ).fetchall()
    assert rows
    assert [r["relname"] for r in rows if not r["relrowsecurity"]] == []


def test_unreachable_database_times_out() -> None:
    """A wrong DATABASE_URL fails within the connect timeout instead of hanging startup."""
    database.close_pool()
    with (
        patch.object(settings, "database_url", "postgresql://nobody@127.0.0.1:1/none_test"),
        patch.object(settings, "database_connect_timeout_seconds", 0.5),
        pytest.raises(PoolTimeout),
    ):
        database.get_pool()
    database.close_pool()


def test_pool_replaces_a_connection_the_server_dropped(test_pool: None) -> None:
    """A pooled connection killed server-side (idle timeout, pooler restart) is not handed out."""
    with database.connection() as conn:
        pid = conn.execute("SELECT pg_backend_pid() AS pid").fetchone()["pid"]
    with pg.connect() as admin:
        admin.execute("SELECT pg_terminate_backend(%s)", (pid,))
        admin.commit()
    with database.connection() as conn:
        assert conn.execute("SELECT 1 AS one").fetchone()["one"] == 1
