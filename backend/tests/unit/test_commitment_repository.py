"""
test_commitment_repository.py — Unit tests for CommitmentRepository.

Real Postgres test database (via the `repo` fixture). Every method is scoped by
user_id (slice 12); a module-level UID stands in for the owner. commitments
has no FK on user_id, so a bare UUID works without creating a user row.
"""

import time
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest

from app.database import Connection
from app.models.commitment import CommitmentStatus
from app.repositories.commitment_repository import CommitmentRepository
from tests import pg

UID = uuid4()  # the owner for these tests


@pytest.fixture(autouse=True)
def _uid_user(db_connection: Connection) -> None:
    """UID owns this module's rows; the schema requires that user to exist."""
    pg.insert_user(db_connection, UID)


def _backdate_updated_at(db_connection: Connection, commitment_id, hours_ago: int) -> None:
    """Test helper: rewrite a commitment's updated_at into the past, so it
    reads as dormant without waiting for real time to pass."""
    backdated = datetime.now(UTC) - timedelta(hours=hours_ago)
    db_connection.execute(
        "UPDATE commitments SET updated_at = %s WHERE id = %s",
        (backdated, commitment_id),
    )
    db_connection.commit()


# ---------------------------------------------------------------------------
# create()
# ---------------------------------------------------------------------------


def test_create_returns_commitment_with_open_status(repo: CommitmentRepository) -> None:
    """New commitments default to OPEN status and have matching create/update timestamps."""
    commitment = repo.create(UID, text="Write tests", due_at=None)

    assert commitment.text == "Write tests"
    assert commitment.status == CommitmentStatus.OPEN
    assert commitment.due_at is None
    assert commitment.created_at == commitment.updated_at


def test_create_with_due_date_persists_due_at(repo: CommitmentRepository) -> None:
    """A commitment with a due_at preserves the timestamp through the round-trip."""
    due = datetime.now(UTC) + timedelta(hours=2)
    commitment = repo.create(UID, text="Test due dates", due_at=due)

    assert commitment.due_at is not None
    assert commitment.due_at.isoformat() == due.isoformat()


def test_create_assigns_unique_ids(repo: CommitmentRepository) -> None:
    """Two commitments created back-to-back get different UUIDs."""
    a = repo.create(UID, text="A", due_at=None)
    b = repo.create(UID, text="B", due_at=None)
    assert a.id != b.id


# ---------------------------------------------------------------------------
# get()
# ---------------------------------------------------------------------------


def test_get_returns_existing_commitment(repo: CommitmentRepository) -> None:
    """get() returns the commitment that was created."""
    created = repo.create(UID, text="Find me", due_at=None)
    fetched = repo.get(UID, created.id)

    assert fetched is not None
    assert fetched.id == created.id
    assert fetched.text == created.text


def test_get_returns_none_for_missing_id(repo: CommitmentRepository) -> None:
    """get() returns None when no commitment has that id."""
    assert repo.get(UID, uuid4()) is None


def test_get_is_scoped_to_owner(repo: CommitmentRepository) -> None:
    """A different user_id can't fetch this user's commitment."""
    created = repo.create(UID, text="Mine", due_at=None)
    assert repo.get(uuid4(), created.id) is None


# ---------------------------------------------------------------------------
# list()
# ---------------------------------------------------------------------------


def test_list_returns_all_commitments(repo: CommitmentRepository) -> None:
    """list() with no filter returns every commitment for the user."""
    repo.create(UID, text="First", due_at=None)
    repo.create(UID, text="Second", due_at=None)
    repo.create(UID, text="Third", due_at=None)

    assert len(repo.list(UID)) == 3


def test_list_is_scoped_to_owner(repo: CommitmentRepository) -> None:
    """Another user's list doesn't include this user's commitments."""
    repo.create(UID, text="Mine", due_at=None)
    assert repo.list(uuid4()) == []


def test_list_filters_by_status(repo: CommitmentRepository) -> None:
    """list(status=...) returns only commitments in that status."""
    a = repo.create(UID, text="A", due_at=None)
    repo.create(UID, text="B", due_at=None)
    repo.update(UID, a.id, status=CommitmentStatus.DONE)

    open_ones = repo.list(UID, status=CommitmentStatus.OPEN)
    done_ones = repo.list(UID, status=CommitmentStatus.DONE)

    assert len(open_ones) == 1
    assert open_ones[0].text == "B"
    assert len(done_ones) == 1
    assert done_ones[0].text == "A"


def test_list_returns_empty_when_no_matches(repo: CommitmentRepository) -> None:
    """list(status=...) returns an empty list when nothing matches."""
    repo.create(UID, text="A", due_at=None)
    assert repo.list(UID, status=CommitmentStatus.DONE) == []


def test_list_orders_by_created_at_descending(repo: CommitmentRepository) -> None:
    """Most recent commitments come first."""
    first = repo.create(UID, text="First", due_at=None)
    time.sleep(0.001)  # ensure distinct timestamps
    second = repo.create(UID, text="Second", due_at=None)

    result = repo.list(UID)
    assert result[0].id == second.id
    assert result[1].id == first.id


# ---------------------------------------------------------------------------
# update()
# ---------------------------------------------------------------------------


def test_update_changes_text(repo: CommitmentRepository) -> None:
    """update(text=...) changes only the text field."""
    c = repo.create(UID, text="Old", due_at=None)
    updated = repo.update(UID, c.id, text="New")

    assert updated is not None
    assert updated.text == "New"


def test_update_changes_status(repo: CommitmentRepository) -> None:
    """update(status=...) changes only the status field."""
    c = repo.create(UID, text="A", due_at=None)
    updated = repo.update(UID, c.id, status=CommitmentStatus.DONE)

    assert updated is not None
    assert updated.status == CommitmentStatus.DONE


def test_update_bumps_updated_at(repo: CommitmentRepository) -> None:
    """update() refreshes the updated_at timestamp."""
    c = repo.create(UID, text="A", due_at=None)
    time.sleep(0.001)
    updated = repo.update(UID, c.id, text="B")

    assert updated is not None
    assert updated.updated_at > c.updated_at


def test_update_preserves_unchanged_fields(repo: CommitmentRepository) -> None:
    """update() only changes provided fields; others stay the same."""
    c = repo.create(UID, text="Original", due_at=None)
    updated = repo.update(UID, c.id, status=CommitmentStatus.DONE)

    assert updated is not None
    assert updated.text == "Original"  # unchanged


def test_update_returns_none_for_missing_id(repo: CommitmentRepository) -> None:
    """update() returns None when the commitment doesn't exist."""
    assert repo.update(UID, uuid4(), text="X") is None


def test_update_with_no_changes_returns_existing(repo: CommitmentRepository) -> None:
    """update() with no fields specified returns the unchanged commitment."""
    c = repo.create(UID, text="A", due_at=None)
    result = repo.update(UID, c.id)  # no field kwargs

    assert result is not None
    assert result.id == c.id
    assert result.text == "A"


# ---------------------------------------------------------------------------
# delete()
# ---------------------------------------------------------------------------


def test_delete_removes_commitment(repo: CommitmentRepository) -> None:
    """delete() removes the commitment from storage."""
    c = repo.create(UID, text="To delete", due_at=None)

    assert repo.delete(UID, c.id) is True
    assert repo.get(UID, c.id) is None


def test_delete_returns_false_for_missing_id(repo: CommitmentRepository) -> None:
    """delete() returns False when the commitment doesn't exist."""
    assert repo.delete(UID, uuid4()) is False


# ---------------------------------------------------------------------------
# stale-plan detection (ADR-0017)
# ---------------------------------------------------------------------------


def test_list_stale_candidates_returns_dormant_open_items(
    repo: CommitmentRepository, db_connection: Connection
) -> None:
    """A dormant open commitment (touched before the cutoff, no due date) qualifies."""
    c = repo.create(UID, text="Dormant", due_at=None)
    _backdate_updated_at(db_connection, c.id, hours_ago=5)

    updated_before = datetime.now(UTC) - timedelta(hours=4)
    candidates = repo.list_stale_candidates(UID, updated_before, date.today())

    assert len(candidates) == 1
    assert candidates[0].id == c.id


def test_list_stale_candidates_excludes_recently_touched(repo: CommitmentRepository) -> None:
    """A commitment touched after the cutoff is not yet stale."""
    repo.create(UID, text="Fresh", due_at=None)

    updated_before = datetime.now(UTC) - timedelta(hours=4)
    candidates = repo.list_stale_candidates(UID, updated_before, date.today())

    assert candidates == []


def test_list_stale_candidates_excludes_future_due_items(
    repo: CommitmentRepository, db_connection: Connection
) -> None:
    """A dormant commitment due in the future doesn't qualify yet — its moment hasn't arrived."""
    future = datetime.now(UTC) + timedelta(days=3)
    c = repo.create(UID, text="Future plan", due_at=future)
    _backdate_updated_at(db_connection, c.id, hours_ago=5)

    updated_before = datetime.now(UTC) - timedelta(hours=4)
    candidates = repo.list_stale_candidates(UID, updated_before, date.today())

    assert candidates == []


def test_list_stale_candidates_includes_overdue_items(
    repo: CommitmentRepository, db_connection: Connection
) -> None:
    """A dormant commitment due in the past qualifies (its moment has come and gone)."""
    past = datetime.now(UTC) - timedelta(days=1)
    c = repo.create(UID, text="Overdue plan", due_at=past)
    _backdate_updated_at(db_connection, c.id, hours_ago=5)

    updated_before = datetime.now(UTC) - timedelta(hours=4)
    candidates = repo.list_stale_candidates(UID, updated_before, date.today())

    assert len(candidates) == 1
    assert candidates[0].id == c.id


def test_list_stale_candidates_excludes_already_sent(
    repo: CommitmentRepository, db_connection: Connection
) -> None:
    """A commitment already asked about (stale_check_sent_at set) is not a candidate again."""
    c = repo.create(UID, text="Already asked", due_at=None)
    _backdate_updated_at(db_connection, c.id, hours_ago=5)
    repo.mark_stale_check_sent(UID, c.id)

    updated_before = datetime.now(UTC) - timedelta(hours=4)
    candidates = repo.list_stale_candidates(UID, updated_before, date.today())

    assert candidates == []


def test_list_stale_candidates_excludes_non_open(
    repo: CommitmentRepository, db_connection: Connection
) -> None:
    """A done commitment is never a stale candidate even if dormant."""
    c = repo.create(UID, text="Done thing", due_at=None)
    repo.update(UID, c.id, status=CommitmentStatus.DONE)
    _backdate_updated_at(db_connection, c.id, hours_ago=5)

    updated_before = datetime.now(UTC) - timedelta(hours=4)
    candidates = repo.list_stale_candidates(UID, updated_before, date.today())

    assert candidates == []


def test_list_stale_candidates_scoped_to_owner(
    repo: CommitmentRepository, db_connection: Connection
) -> None:
    """A different user's dormant commitment never shows up in this user's candidates."""
    c = repo.create(pg.insert_user(db_connection), text="Someone else's plan", due_at=None)
    _backdate_updated_at(db_connection, c.id, hours_ago=5)

    updated_before = datetime.now(UTC) - timedelta(hours=4)
    assert repo.list_stale_candidates(UID, updated_before, date.today()) == []


def test_mark_stale_check_sent_sets_timestamp(
    repo: CommitmentRepository, db_connection: Connection
) -> None:
    """mark_stale_check_sent() records a non-null timestamp on the row."""
    c = repo.create(UID, text="A", due_at=None)
    repo.mark_stale_check_sent(UID, c.id)

    row = db_connection.execute(
        "SELECT stale_check_sent_at FROM commitments WHERE id = %s", (c.id,)
    ).fetchone()
    assert row["stale_check_sent_at"] is not None


def test_stale_check_sent_at_exposed_on_response(repo: CommitmentRepository) -> None:
    """stale_check_sent_at round-trips through CommitmentResponse — the
    client needs it to schedule its own native-local-notification check-in
    and skip commitments the server has already asked about."""
    c = repo.create(UID, text="A", due_at=None)
    assert c.stale_check_sent_at is None

    repo.mark_stale_check_sent(UID, c.id)
    fetched = repo.get(UID, c.id)
    assert fetched is not None
    assert fetched.stale_check_sent_at is not None


def test_list_pending_stale_checks_returns_sent_unacknowledged(repo: CommitmentRepository) -> None:
    """A commitment that's been asked about but not yet acknowledged is pending."""
    c = repo.create(UID, text="Pending", due_at=None)
    repo.mark_stale_check_sent(UID, c.id)

    pending = repo.list_pending_stale_checks(UID)

    assert len(pending) == 1
    assert pending[0].id == c.id


def test_list_pending_stale_checks_excludes_acknowledged(repo: CommitmentRepository) -> None:
    """Once acknowledged, a check-in is no longer pending."""
    c = repo.create(UID, text="Acked", due_at=None)
    repo.mark_stale_check_sent(UID, c.id)
    repo.mark_stale_check_acknowledged(UID, c.id)

    assert repo.list_pending_stale_checks(UID) == []


def test_list_pending_stale_checks_excludes_never_sent(repo: CommitmentRepository) -> None:
    """A commitment never asked about isn't 'pending' — nothing was sent."""
    repo.create(UID, text="Never asked", due_at=None)
    assert repo.list_pending_stale_checks(UID) == []


def test_clear_stale_check_resets_both_timestamps(
    repo: CommitmentRepository, db_connection: Connection
) -> None:
    """clear_stale_check() resets sent + acknowledged back to NULL (used on
    recurring roll-forward — a new occurrence starts with a clean slate)."""
    c = repo.create(UID, text="Routine", due_at=datetime.now(UTC) + timedelta(hours=1))
    repo.mark_stale_check_sent(UID, c.id)
    repo.mark_stale_check_acknowledged(UID, c.id)

    repo.clear_stale_check(UID, c.id)

    row = db_connection.execute(
        "SELECT stale_check_sent_at, stale_check_acknowledged_at FROM commitments WHERE id = %s",
        (c.id,),
    ).fetchone()
    assert row["stale_check_sent_at"] is None
    assert row["stale_check_acknowledged_at"] is None


# ---------------------------------------------------------------------------
# Timed blocks (ADR-0027): duration_minutes + focus
# ---------------------------------------------------------------------------


def test_create_defaults_to_no_duration_and_unguarded(repo: CommitmentRepository) -> None:
    """Without block fields a commitment has no length and isn't guarded."""
    commitment = repo.create(UID, text="Call mom", due_at=None)

    assert commitment.duration_minutes is None
    assert commitment.focus is False


def test_create_persists_duration_and_focus(repo: CommitmentRepository) -> None:
    """A timed, guarded block round-trips through the database."""
    due = datetime.now(UTC) + timedelta(hours=2)
    created = repo.create(UID, text="Interview prep", due_at=due, duration_minutes=90, focus=True)

    fetched = repo.get(UID, created.id)
    assert fetched is not None
    assert fetched.duration_minutes == 90
    assert fetched.focus is True


def test_update_changes_duration_and_focus(repo: CommitmentRepository) -> None:
    """update() sets new block fields and leaves them alone when omitted."""
    created = repo.create(UID, text="Write", due_at=None, duration_minutes=30)

    updated = repo.update(UID, created.id, duration_minutes=120, focus=True)
    assert updated is not None
    assert updated.duration_minutes == 120
    assert updated.focus is True

    untouched = repo.update(UID, created.id, text="Write chapter 2")
    assert untouched is not None
    assert untouched.duration_minutes == 120
    assert untouched.focus is True


def test_update_can_turn_focus_off(repo: CommitmentRepository) -> None:
    """focus=False is a real change, not "leave unchanged"."""
    created = repo.create(UID, text="Deep work", due_at=None, focus=True)

    updated = repo.update(UID, created.id, focus=False)

    assert updated is not None
    assert updated.focus is False


def test_set_duration_minutes_clears_the_length(repo: CommitmentRepository) -> None:
    """set_duration_minutes(None) removes the length entirely."""
    created = repo.create(UID, text="Prep", due_at=None, duration_minutes=45)

    cleared = repo.set_duration_minutes(UID, created.id, None)

    assert cleared is not None
    assert cleared.duration_minutes is None


def test_set_duration_minutes_is_scoped_to_owner(repo: CommitmentRepository) -> None:
    """Another user's commitment can't be changed (returns None, row untouched)."""
    created = repo.create(UID, text="Prep", due_at=None, duration_minutes=45)

    assert repo.set_duration_minutes(uuid4(), created.id, None) is None
    fetched = repo.get(UID, created.id)
    assert fetched is not None
    assert fetched.duration_minutes == 45
