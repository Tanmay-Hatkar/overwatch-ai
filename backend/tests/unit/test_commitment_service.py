"""
test_commitment_service.py — Unit tests for CommitmentService.

The service is mostly delegation, tested against a real repository (via the
`service` fixture). Every method is scoped by user_id (slice 12), so a
module-level UID stands in for the signed-in user. commitments.user_id has
no FK constraint, so a bare UUID works without creating a user row.
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from app.database import Connection
from app.models.commitment import (
    CommitmentCreate,
    CommitmentStatus,
    CommitmentUpdate,
    Recurrence,
)
from app.services.commitment_service import CommitmentService
from tests import pg

UID = uuid4()  # stands in for the signed-in user across these tests


@pytest.fixture(autouse=True)
def _uid_user(db_connection: Connection) -> None:
    """UID owns this module's rows; the schema requires that user to exist."""
    pg.insert_user(db_connection, UID)


# ---------------------------------------------------------------------------
# recurrence
# ---------------------------------------------------------------------------


def test_completing_a_daily_recurring_commitment_rolls_it_forward(
    service: CommitmentService,
) -> None:
    """Marking a daily routine done keeps it OPEN and advances due_at to tomorrow."""
    due = datetime.now(UTC) - timedelta(hours=1)  # already due (e.g. tonight's slot)
    created = service.create(
        UID, CommitmentCreate(text="Night routine", due_at=due, recurrence=Recurrence.DAILY)
    )

    updated = service.update(UID, created.id, CommitmentUpdate(status=CommitmentStatus.DONE))

    assert updated is not None
    # Did NOT close — it rolled forward and stays open for the next occurrence.
    assert updated.status == CommitmentStatus.OPEN
    assert updated.recurrence == Recurrence.DAILY
    assert updated.due_at is not None
    assert updated.due_at > datetime.now(UTC)  # in the future
    assert updated.due_at.hour == due.hour  # same time of day


def test_completing_a_recurring_commitment_with_no_due_date_stays_open(
    service: CommitmentService,
) -> None:
    """A recurring commitment with no due_at (e.g. "stretch every day", no
    time) has no anchor to advance from — it must still roll back to OPEN
    rather than being skipped and left permanently DONE."""
    created = service.create(
        UID, CommitmentCreate(text="Stretch", due_at=None, recurrence=Recurrence.DAILY)
    )

    updated = service.update(UID, created.id, CommitmentUpdate(status=CommitmentStatus.DONE))

    assert updated is not None
    assert updated.status == CommitmentStatus.OPEN
    assert updated.recurrence == Recurrence.DAILY
    assert updated.due_at is None


def test_completing_a_non_recurring_commitment_closes_it(
    service: CommitmentService,
) -> None:
    """A one-off (recurrence=none) marked done is actually closed."""
    created = service.create(
        UID, CommitmentCreate(text="Pay rent", due_at=datetime.now(UTC) + timedelta(hours=1))
    )
    updated = service.update(UID, created.id, CommitmentUpdate(status=CommitmentStatus.DONE))
    assert updated is not None
    assert updated.status == CommitmentStatus.DONE


def test_completing_recurring_commitment_clears_stale_check_state(
    service: CommitmentService,
) -> None:
    """A rolled-forward occurrence is a new instance, not the same dormant
    plan (ADR-0017) — so a pending stale check-in on it is cleared rather
    than silently carried into the new occurrence."""
    due = datetime.now(UTC) - timedelta(hours=1)
    created = service.create(
        UID, CommitmentCreate(text="Night routine", due_at=due, recurrence=Recurrence.DAILY)
    )
    service.mark_stale_check_sent(UID, created.id)
    assert len(service.list_pending_stale_checks(UID)) == 1

    service.update(UID, created.id, CommitmentUpdate(status=CommitmentStatus.DONE))

    assert service.list_pending_stale_checks(UID) == []


# ---------------------------------------------------------------------------
# create()
# ---------------------------------------------------------------------------


def test_create_extracts_text_and_due_at_from_payload(service: CommitmentService) -> None:
    """The service unpacks CommitmentCreate fields and forwards to the repository."""
    due = datetime.now(UTC) + timedelta(hours=1)
    payload = CommitmentCreate(text="Plan slice 2", due_at=due)

    result = service.create(UID, payload)

    assert result.text == "Plan slice 2"
    assert result.due_at is not None
    assert result.due_at.isoformat() == due.isoformat()
    assert result.status == CommitmentStatus.OPEN


def test_create_works_without_due_date(service: CommitmentService) -> None:
    """due_at is optional in CommitmentCreate; service handles None."""
    payload = CommitmentCreate(text="No deadline", due_at=None)
    result = service.create(UID, payload)

    assert result.text == "No deadline"
    assert result.due_at is None


# ---------------------------------------------------------------------------
# get()
# ---------------------------------------------------------------------------


def test_get_returns_existing(service: CommitmentService) -> None:
    """get() returns a commitment created through the service."""
    created = service.create(UID, CommitmentCreate(text="Find me", due_at=None))
    fetched = service.get(UID, created.id)

    assert fetched is not None
    assert fetched.id == created.id


def test_get_returns_none_for_missing(service: CommitmentService) -> None:
    """get() returns None for nonexistent ids."""
    assert service.get(UID, uuid4()) is None


def test_get_is_scoped_to_owner(service: CommitmentService) -> None:
    """A different user can't see this user's commitment."""
    created = service.create(UID, CommitmentCreate(text="Private", due_at=None))
    other_user = uuid4()
    assert service.get(other_user, created.id) is None


# ---------------------------------------------------------------------------
# list()
# ---------------------------------------------------------------------------


def test_list_returns_all_by_default(service: CommitmentService) -> None:
    """list() with no filter returns every commitment for the user."""
    service.create(UID, CommitmentCreate(text="A", due_at=None))
    service.create(UID, CommitmentCreate(text="B", due_at=None))
    service.create(UID, CommitmentCreate(text="C", due_at=None))

    assert len(service.list(UID)) == 3


def test_list_is_scoped_to_owner(service: CommitmentService) -> None:
    """One user's commitments don't appear in another user's list."""
    service.create(UID, CommitmentCreate(text="Mine", due_at=None))
    assert len(service.list(uuid4())) == 0


def test_list_filters_by_status(service: CommitmentService) -> None:
    """list(status=...) forwards the filter to the repository."""
    a = service.create(UID, CommitmentCreate(text="A", due_at=None))
    service.create(UID, CommitmentCreate(text="B", due_at=None))
    service.update(UID, a.id, CommitmentUpdate(status=CommitmentStatus.DONE))

    assert len(service.list(UID, status=CommitmentStatus.OPEN)) == 1
    assert len(service.list(UID, status=CommitmentStatus.DONE)) == 1


# ---------------------------------------------------------------------------
# update()
# ---------------------------------------------------------------------------


def test_update_extracts_fields_from_payload(service: CommitmentService) -> None:
    """The service unpacks CommitmentUpdate fields and forwards to the repository."""
    created = service.create(UID, CommitmentCreate(text="Original", due_at=None))
    payload = CommitmentUpdate(text="Changed", status=CommitmentStatus.DONE)

    updated = service.update(UID, created.id, payload)

    assert updated is not None
    assert updated.text == "Changed"
    assert updated.status == CommitmentStatus.DONE


def test_update_returns_none_for_missing_id(service: CommitmentService) -> None:
    """update() returns None when the commitment doesn't exist."""
    assert service.update(UID, uuid4(), CommitmentUpdate(text="X")) is None


# ---------------------------------------------------------------------------
# delete()
# ---------------------------------------------------------------------------


def test_delete_returns_true_on_success(service: CommitmentService) -> None:
    """delete() returns True when the commitment existed and was removed."""
    created = service.create(UID, CommitmentCreate(text="To delete", due_at=None))
    assert service.delete(UID, created.id) is True
    assert service.get(UID, created.id) is None


def test_delete_returns_false_for_missing(service: CommitmentService) -> None:
    """delete() returns False when no commitment with that id exists."""
    assert service.delete(UID, uuid4()) is False


# ---------------------------------------------------------------------------
# Timed blocks (ADR-0027): duration_minutes + focus
# ---------------------------------------------------------------------------


def test_create_threads_duration_and_focus(service: CommitmentService) -> None:
    """Block fields on the create payload reach the stored commitment."""
    due = datetime.now(UTC) + timedelta(hours=3)
    created = service.create(
        UID, CommitmentCreate(text="Interview prep", due_at=due, duration_minutes=90, focus=True)
    )

    assert created.duration_minutes == 90
    assert created.focus is True


def test_update_omitting_duration_leaves_it_unchanged(service: CommitmentService) -> None:
    """A PATCH that doesn't mention duration_minutes keeps the existing length."""
    created = service.create(UID, CommitmentCreate(text="Prep", duration_minutes=60))

    updated = service.update(UID, created.id, CommitmentUpdate(text="Prep slides"))

    assert updated is not None
    assert updated.duration_minutes == 60


def test_update_with_explicit_null_duration_clears_it(service: CommitmentService) -> None:
    """An explicit duration_minutes=None in the payload removes the length."""
    created = service.create(UID, CommitmentCreate(text="Prep", duration_minutes=60))

    updated = service.update(UID, created.id, CommitmentUpdate(duration_minutes=None))

    assert updated is not None
    assert updated.duration_minutes is None


def test_update_sets_duration_and_focus(service: CommitmentService) -> None:
    """A PATCH can lengthen the block and guard it in one call."""
    created = service.create(UID, CommitmentCreate(text="Prep", duration_minutes=60))

    updated = service.update(UID, created.id, CommitmentUpdate(duration_minutes=120, focus=True))

    assert updated is not None
    assert updated.duration_minutes == 120
    assert updated.focus is True


def test_clearing_duration_on_missing_commitment_returns_none(
    service: CommitmentService,
) -> None:
    """Clearing the length of a commitment that doesn't exist is a 404, not a crash."""
    assert service.update(UID, uuid4(), CommitmentUpdate(duration_minutes=None)) is None


def test_rolling_forward_a_recurring_block_keeps_its_length_and_guard(
    service: CommitmentService,
) -> None:
    """The next occurrence of a recurring block is the same shape of block."""
    due = datetime.now(UTC) - timedelta(hours=1)
    created = service.create(
        UID,
        CommitmentCreate(
            text="Morning writing",
            due_at=due,
            recurrence=Recurrence.DAILY,
            duration_minutes=45,
            focus=True,
        ),
    )

    rolled = service.update(UID, created.id, CommitmentUpdate(status=CommitmentStatus.DONE))

    assert rolled is not None
    assert rolled.duration_minutes == 45
    assert rolled.focus is True


# ---------------------------------------------------------------------------
# must-do (ADR-0044)
# ---------------------------------------------------------------------------


def test_moving_the_star_rolls_back_with_the_transaction_around_it(
    service: CommitmentService,
) -> None:
    """A must-do created inside a failed atomic() block leaves the old star in place."""
    old = service.create(UID, CommitmentCreate(text="Old must-do", must_do=True))

    with pytest.raises(RuntimeError), service.atomic():
        service.create(UID, CommitmentCreate(text="New must-do", must_do=True))
        raise RuntimeError("the rest of the batch failed")

    starred = [c.text for c in service.list(UID) if c.must_do]
    assert starred == ["Old must-do"]
    assert service.get(UID, old.id).must_do is True
