"""
test_commitment_kinds.py — Commitment kinds (ADR-0041): the pure rules in
commitment_kinds, the defaults CommitmentService applies on create and
update, and migration 018's back-fill of existing rows.
"""

import shutil
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import pytest

from app.config import settings
from app.database import Connection
from app.migrations import _MIGRATIONS_DIR, run_migrations
from app.models.commitment import CommitmentCreate, CommitmentKind, CommitmentUpdate
from app.services.commitment_kinds import infer_kind, kind_fields, kind_noun, parse_kind
from app.services.commitment_service import CommitmentService
from tests import pg

UID = uuid4()
LATER = datetime.now(UTC).replace(microsecond=0) + timedelta(days=2)


@pytest.fixture(autouse=True)
def _uid_user(db_connection: Connection) -> None:
    pg.insert_user(db_connection, UID)


# ---------------------------------------------------------------------------
# Pure rules
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("focus", "duration", "expected"),
    [
        (True, None, CommitmentKind.FOCUS),
        (True, 90, CommitmentKind.FOCUS),
        (False, 60, CommitmentKind.EVENT),
        (False, None, CommitmentKind.TODO),
    ],
)
def test_infer_kind(focus: bool, duration: int | None, expected: CommitmentKind) -> None:
    assert infer_kind(focus, duration) == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("meeting", CommitmentKind.MEETING),
        (" Focus ", CommitmentKind.FOCUS),
        ("routine", CommitmentKind.ROUTINE),
        ("errand", None),
        (None, None),
        (3, None),
    ],
)
def test_parse_kind(raw: object, expected: CommitmentKind | None) -> None:
    assert parse_kind(raw) == expected


def test_timed_meeting_and_event_get_default_lengths_and_no_guard() -> None:
    meeting = kind_fields(CommitmentKind.MEETING, True, None, True)
    event = kind_fields(CommitmentKind.EVENT, True, None, False)
    assert meeting == (CommitmentKind.MEETING, settings.kind_meeting_default_minutes, False)
    assert event == (CommitmentKind.EVENT, settings.kind_event_default_minutes, False)


def test_a_stated_length_is_kept() -> None:
    assert kind_fields(CommitmentKind.MEETING, True, 45, False)[1] == 45


def test_a_timed_focus_block_is_always_guarded() -> None:
    assert kind_fields(CommitmentKind.FOCUS, True, None, False) == (
        CommitmentKind.FOCUS,
        settings.kind_focus_default_minutes,
        True,
    )
    assert kind_fields(CommitmentKind.FOCUS, False, None, True) == (
        CommitmentKind.FOCUS,
        None,
        False,
    )


def test_untimed_items_get_no_length() -> None:
    assert kind_fields(CommitmentKind.MEETING, False, None, False)[1] is None
    assert kind_fields(CommitmentKind.TODO, False, None, False) == (
        CommitmentKind.TODO,
        None,
        False,
    )


def test_reminder_is_a_moment_never_guarded() -> None:
    assert kind_fields(CommitmentKind.REMINDER, True, None, True) == (
        CommitmentKind.REMINDER,
        None,
        False,
    )


def test_todo_and_routine_keep_what_they_were_given() -> None:
    assert kind_fields(CommitmentKind.ROUTINE, True, 45, True) == (
        CommitmentKind.ROUTINE,
        45,
        True,
    )


def test_kind_noun() -> None:
    assert kind_noun(CommitmentKind.EVENT) == "an event"
    assert kind_noun(CommitmentKind.FOCUS) == "a focus block"


# ---------------------------------------------------------------------------
# CommitmentService
# ---------------------------------------------------------------------------


def test_create_without_a_kind_infers_one(service: CommitmentService) -> None:
    todo = service.create(UID, CommitmentCreate(text="Renew passport"))
    block = service.create(UID, CommitmentCreate(text="Gym", due_at=LATER, duration_minutes=60))
    guarded = service.create(UID, CommitmentCreate(text="Write", due_at=LATER, focus=True))
    assert (todo.kind, block.kind, guarded.kind) == (
        CommitmentKind.TODO,
        CommitmentKind.EVENT,
        CommitmentKind.FOCUS,
    )


def test_create_a_meeting_applies_its_defaults(service: CommitmentService) -> None:
    created = service.create(
        UID, CommitmentCreate(text="Meet Sam", due_at=LATER, kind=CommitmentKind.MEETING)
    )
    assert created.kind == CommitmentKind.MEETING
    assert created.duration_minutes == settings.kind_meeting_default_minutes
    assert created.focus is False
    assert service.get(UID, created.id) == created


def test_changing_the_kind_applies_the_new_kinds_defaults(service: CommitmentService) -> None:
    created = service.create(UID, CommitmentCreate(text="Essay", due_at=LATER))
    updated = service.update(UID, created.id, CommitmentUpdate(kind=CommitmentKind.FOCUS))
    assert updated is not None
    assert (updated.kind, updated.focus) == (CommitmentKind.FOCUS, True)
    assert updated.duration_minutes == settings.kind_focus_default_minutes


def test_an_update_without_a_kind_keeps_it(service: CommitmentService) -> None:
    created = service.create(
        UID, CommitmentCreate(text="Call mom", due_at=LATER, kind=CommitmentKind.REMINDER)
    )
    updated = service.update(UID, created.id, CommitmentUpdate(text="Call mom back"))
    assert updated is not None and updated.kind == CommitmentKind.REMINDER


# ---------------------------------------------------------------------------
# Migration 018 back-fill
# ---------------------------------------------------------------------------


def test_migration_backfills_kind_from_existing_fields(
    db_connection: Connection, tmp_path: Path
) -> None:
    """Rows from before kinds: focus => focus, a length => event, else todo."""
    schema = "kind_backfill_test"
    before = tmp_path / "before"
    before.mkdir()
    for sql in sorted(_MIGRATIONS_DIR.glob("*.sql")):
        if sql.name < "018":
            shutil.copy(sql, before / sql.name)
    conn = db_connection
    conn.execute(f"DROP SCHEMA IF EXISTS {schema} CASCADE")
    conn.execute(f"CREATE SCHEMA {schema}")
    conn.execute(f"SET search_path TO {schema}")
    conn.commit()
    try:
        with patch("app.migrations._MIGRATIONS_DIR", before):
            run_migrations(conn)
        pg.insert_user(conn, UID)
        for text, focus, duration in [
            ("Write", True, 90),
            ("Gym", False, 60),
            ("Tax", False, None),
        ]:
            conn.execute(
                "INSERT INTO commitments (id, user_id, text, status, focus, duration_minutes,"
                " created_at, updated_at) VALUES (%s, %s, %s, 'open', %s, %s, now(), now())",
                (uuid4(), UID, text, focus, duration),
            )
        conn.commit()
        run_migrations(conn)  # the real folder: applies 018 only
        rows = conn.execute("SELECT text, kind FROM commitments ORDER BY text").fetchall()
        assert {r["text"]: r["kind"] for r in rows} == {
            "Gym": "event",
            "Tax": "todo",
            "Write": "focus",
        }
    finally:
        conn.rollback()
        conn.execute(f"DROP SCHEMA {schema} CASCADE")
        conn.execute("SET search_path TO public")
        conn.commit()
