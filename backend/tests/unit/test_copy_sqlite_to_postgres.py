"""
test_copy_sqlite_to_postgres.py — Tests for the one-shot SQLite -> Postgres copy (ADR-0038).

Each test builds a small SQLite file with the real final SQLite schema
(tests/fixtures/sqlite_schema_016.sql), copies it into the Postgres test
database with the script, and reads the result back.
"""

import importlib.util
import json
import sqlite3
from datetime import UTC, date, datetime
from pathlib import Path
from uuid import UUID, uuid4

import pytest

from app.database import Connection
from app.repositories.commitment_repository import CommitmentRepository
from app.repositories.conversation_repository import ConversationRepository
from tests import pg

_SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "copy_sqlite_to_postgres.py"
_SCHEMA = Path(__file__).resolve().parents[1] / "fixtures" / "sqlite_schema_016.sql"

_spec = importlib.util.spec_from_file_location("copy_sqlite_to_postgres", _SCRIPT)
assert _spec is not None and _spec.loader is not None
copy_script = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(copy_script)

USER = "9208fc01-1837-49dc-8916-a19efa328b13"
C1 = "1245bb47-161f-4054-bdd3-d085017e91cf"
C2 = "504670b6-ce4c-4ced-8469-cd18023a3d14"


def _sqlite_db(path: Path) -> sqlite3.Connection:
    """A SQLite file at the final schema, with one user, two commitments, history and events."""
    conn = sqlite3.connect(path)
    conn.executescript(_SCHEMA.read_text(encoding="utf-8"))
    conn.executemany(
        "INSERT INTO schema_migrations VALUES (?, '2026-06-01T00:00:00+00:00')",
        [(f"{n:03d}",) for n in range(1, 17)],
    )
    conn.execute(
        "INSERT INTO users VALUES (?, 'g-1', 'me@example.com', 'Me', NULL, "
        "'2026-06-07T02:50:18.786746+00:00', '2026-12-03T00:26:49.139800+00:00')",
        (USER,),
    )
    conn.execute(
        "INSERT INTO commitments (id, text, due_at, status, created_at, updated_at, user_id, "
        "focus, duration_minutes) VALUES (?, 'Gym', '2026-10-05T23:00:00-04:00', 'open', "
        "'2026-06-08T23:55:48.431989+00:00', '2026-06-08T23:55:48.431989+00:00', ?, 1, 45)",
        (C1, USER),
    )
    conn.execute(
        "INSERT INTO commitments (id, text, due_at, status, created_at, updated_at, user_id) "
        "VALUES (?, 'Call mom', NULL, 'done', '2026-06-09T10:00:00+00:00', "
        "'2026-06-09T11:00:00', ?)",
        (C2, USER),
    )
    conn.execute(
        "INSERT INTO google_calendar_tokens VALUES (?, 'tok', 'refresh', "
        "'https://oauth2.googleapis.com/token', 'cid', 'secret', 'scope', "
        "'2026-06-17T22:19:30.137741', '2026-06-12T00:07:01+00:00', '2026-06-17T21:19:31+00:00')",
        (USER,),
    )
    conn.execute(
        "INSERT INTO briefings VALUES (?, ?, '2026-06-07', 'Morning', 2, 0, "
        "'2026-06-07T14:30:56.409815+00:00')",
        (str(uuid4()), USER),
    )
    for i in range(3):
        conn.execute(
            "INSERT INTO conversation_turns VALUES (?, ?, 'user', ?, "
            "'2026-06-12T02:17:26.397406+00:00')",
            (str(uuid4()), USER, f"turn {i}"),
        )
    conn.execute(
        "INSERT INTO usage_events VALUES (?, ?, 'evt-1', 'app_open', "
        "'2026-12-16T10:00:00+00:00', ?, '2026-12-16T10:00:01+00:00')",
        (str(uuid4()), USER, json.dumps({"screen": "home"})),
    )
    conn.commit()
    return conn


@pytest.fixture
def sqlite_path(tmp_path: Path) -> Path:
    path = tmp_path / "overwatch.db"
    _sqlite_db(path).close()
    return path


def _count(conn: Connection, table: str) -> int:
    conn.commit()
    return conn.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"]


def test_copies_every_row_with_ids_and_types(sqlite_path: Path, db_connection: Connection) -> None:
    assert copy_script.run(sqlite_path, pg.database_url(), mirror=False, dry_run=False) == 0

    user_id = UUID(USER)
    gym = CommitmentRepository(db_connection).get(user_id, UUID(C1))
    assert gym is not None
    assert gym.due_at == datetime(2026, 10, 6, 3, 0, tzinfo=UTC)
    assert (gym.focus, gym.duration_minutes) == (True, 45)
    call = CommitmentRepository(db_connection).get(user_id, UUID(C2))
    assert call is not None
    assert call.updated_at == datetime(2026, 6, 9, 11, 0, tzinfo=UTC)  # naive read as UTC

    turns = ConversationRepository(db_connection).recent(user_id, limit=10)
    assert [t.content for t in turns] == ["turn 0", "turn 1", "turn 2"]

    row = db_connection.execute("SELECT date FROM briefings").fetchone()
    assert row["date"] == date(2026, 6, 7)
    event = db_connection.execute("SELECT properties FROM usage_events").fetchone()
    assert event["properties"] == {"screen": "home"}
    token = db_connection.execute("SELECT expiry FROM google_calendar_tokens").fetchone()
    assert token["expiry"] == "2026-06-17T22:19:30.137741"


def test_rerun_is_idempotent_and_picks_up_changes(
    sqlite_path: Path, db_connection: Connection
) -> None:
    url = pg.database_url()
    assert copy_script.run(sqlite_path, url, mirror=False, dry_run=False) == 0
    with sqlite3.connect(sqlite_path) as conn:
        conn.execute("UPDATE commitments SET status = 'done' WHERE id = ?", (C1,))
    assert copy_script.run(sqlite_path, url, mirror=False, dry_run=False) == 0

    assert _count(db_connection, "commitments") == 2
    gym = CommitmentRepository(db_connection).get(UUID(USER), UUID(C1))
    assert gym is not None and gym.status.value == "done"


def test_new_turns_sort_after_copied_history(sqlite_path: Path, db_connection: Connection) -> None:
    assert copy_script.run(sqlite_path, pg.database_url(), mirror=False, dry_run=False) == 0
    repo = ConversationRepository(db_connection)
    repo.append(UUID(USER), "assistant", "after the move")
    assert repo.recent(UUID(USER), limit=1)[0].content == "after the move"


def test_mirror_removes_rows_sqlite_no_longer_has(
    sqlite_path: Path, db_connection: Connection
) -> None:
    url = pg.database_url()
    assert copy_script.run(sqlite_path, url, mirror=False, dry_run=False) == 0
    with sqlite3.connect(sqlite_path) as conn:
        conn.execute("DELETE FROM commitments WHERE id = ?", (C2,))

    assert copy_script.run(sqlite_path, url, mirror=False, dry_run=False) == 0
    assert _count(db_connection, "commitments") == 2  # plain upsert keeps it

    assert copy_script.run(sqlite_path, url, mirror=True, dry_run=False) == 0
    assert _count(db_connection, "commitments") == 1


def test_dry_run_changes_nothing(sqlite_path: Path, db_connection: Connection) -> None:
    assert copy_script.run(sqlite_path, pg.database_url(), mirror=False, dry_run=True) == 0
    assert _count(db_connection, "users") == 0


def test_mirror_verification_fails_on_unexpected_rows(
    sqlite_path: Path, db_connection: Connection
) -> None:
    """Without --mirror an extra Postgres row is allowed; verify_table rejects it under mirror."""
    assert copy_script.run(sqlite_path, pg.database_url(), mirror=False, dry_run=False) == 0
    extra = pg.insert_user(db_connection)
    spec = next(s for s in copy_script.TABLES if s.name == "users")
    with pytest.raises(copy_script.CopyVerificationError):
        copy_script.verify_table(db_connection, spec, [UUID(USER)], mirror=True)
    assert copy_script.verify_table(db_connection, spec, [UUID(USER)], mirror=False) == (1, 2)
    assert extra != UUID(USER)


def test_wrong_schema_version_is_refused(sqlite_path: Path, db_connection: Connection) -> None:
    with sqlite3.connect(sqlite_path) as conn:
        conn.execute("DELETE FROM schema_migrations WHERE version = '016'")
    assert copy_script.run(sqlite_path, pg.database_url(), mirror=False, dry_run=False) == 1
    assert _count(db_connection, "users") == 0


def test_missing_file_is_refused(tmp_path: Path) -> None:
    assert copy_script.run(tmp_path / "nope.db", pg.database_url(), False, False) == 1


def test_source_is_opened_read_only(sqlite_path: Path) -> None:
    conn = copy_script.open_sqlite_read_only(sqlite_path)
    with pytest.raises(sqlite3.OperationalError):
        conn.execute("DELETE FROM users")
    conn.close()
