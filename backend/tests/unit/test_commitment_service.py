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
    CommitmentResponse,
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


# ---------------------------------------------------------------------------
# reminder phrase and the time it was written for
# ---------------------------------------------------------------------------


def _study_at_quarter_past(
    service: CommitmentService, recurrence: Recurrence = Recurrence.NONE
) -> CommitmentResponse:
    """A 15 min study task at 21:15 UTC whose phrase names that time."""
    return service.create(
        UID,
        CommitmentCreate(
            text="Study",
            due_at=datetime(2026, 12, 23, 21, 15, tzinfo=UTC),
            duration_minutes=15,
            recurrence=recurrence,
            reminder_phrase="You said you'd study at 9:15 — starting?",
        ),
    )


def test_moving_a_task_by_hand_drops_the_phrase_written_for_the_old_time(
    service: CommitmentService,
) -> None:
    """The owner's case: made for 9:15, moved to 9:05, still said 9:15."""
    created = _study_at_quarter_past(service)
    moved_to = datetime(2026, 12, 23, 21, 5, tzinfo=UTC)

    moved = service.update(UID, created.id, CommitmentUpdate(due_at=moved_to))

    assert moved is not None
    assert moved.due_at == moved_to
    assert moved.reminder_phrase is None


def test_clearing_the_time_drops_the_phrase_written_for_it(service: CommitmentService) -> None:
    """A task moved to "Anytime" no longer has the time its phrase names."""
    created = _study_at_quarter_past(service)

    cleared = service.update(UID, created.id, CommitmentUpdate(due_at=None))

    assert cleared is not None
    assert cleared.due_at is None
    assert cleared.reminder_phrase is None


def test_moving_a_task_with_a_new_phrase_keeps_the_new_one(service: CommitmentService) -> None:
    """Chat sends the new time and a phrase for it together."""
    created = _study_at_quarter_past(service)

    moved = service.update(
        UID,
        created.id,
        CommitmentUpdate(
            due_at=datetime(2026, 12, 23, 21, 5, tzinfo=UTC),
            reminder_phrase="You said you'd study at 9:05 — starting?",
        ),
    )

    assert moved is not None
    assert moved.reminder_phrase == "You said you'd study at 9:05 — starting?"


def test_an_edit_that_leaves_the_time_alone_keeps_the_phrase(service: CommitmentService) -> None:
    """The edit sheet always sends due_at, also when only the length changed."""
    created = _study_at_quarter_past(service)

    edited = service.update(
        UID, created.id, CommitmentUpdate(due_at=created.due_at, duration_minutes=30)
    )

    assert edited is not None
    assert edited.reminder_phrase == created.reminder_phrase


def test_rolling_a_routine_forward_and_undoing_it_keep_the_phrase(
    service: CommitmentService,
) -> None:
    """The next occurrence, and Undo's move back, are at the same time of day."""
    created = _study_at_quarter_past(service, Recurrence.DAILY)

    rolled = service.update(UID, created.id, CommitmentUpdate(status=CommitmentStatus.DONE))
    assert rolled is not None
    assert rolled.due_at != created.due_at
    assert rolled.reminder_phrase == created.reminder_phrase

    undone = service.update(
        UID, created.id, CommitmentUpdate(status=CommitmentStatus.OPEN, due_at=created.due_at)
    )
    assert undone is not None
    assert undone.due_at == created.due_at
    assert undone.reminder_phrase == created.reminder_phrase


def test_moving_a_routine_to_another_time_of_day_drops_the_phrase(
    service: CommitmentService,
) -> None:
    """A routine's phrase survives a new day, not a new clock time."""
    created = _study_at_quarter_past(service, Recurrence.DAILY)

    moved = service.update(
        UID, created.id, CommitmentUpdate(due_at=datetime(2026, 12, 24, 21, 5, tzinfo=UTC))
    )

    assert moved is not None
    assert moved.reminder_phrase is None


def test_moving_a_weekly_routine_to_another_weekday_drops_the_phrase(
    service: CommitmentService,
) -> None:
    """A weekly routine's phrase may name its day, so only whole weeks keep it."""
    created = _study_at_quarter_past(service, Recurrence.WEEKLY)

    week_later = service.update(
        UID, created.id, CommitmentUpdate(due_at=datetime(2026, 12, 30, 21, 15, tzinfo=UTC))
    )
    assert week_later is not None
    assert week_later.reminder_phrase == created.reminder_phrase

    next_day = service.update(
        UID, created.id, CommitmentUpdate(due_at=datetime(2026, 12, 31, 21, 15, tzinfo=UTC))
    )
    assert next_day is not None
    assert next_day.reminder_phrase is None


def test_moving_a_task_to_a_time_with_no_offset_works(service: CommitmentService) -> None:
    """PATCH accepts a due_at without an offset, which the database reads as UTC."""
    created = _study_at_quarter_past(service)

    same = service.update(UID, created.id, CommitmentUpdate(due_at=datetime(2026, 12, 23, 21, 15)))
    assert same is not None
    assert same.reminder_phrase == created.reminder_phrase

    moved = service.update(UID, created.id, CommitmentUpdate(due_at=datetime(2026, 12, 23, 21, 5)))
    assert moved is not None
    assert moved.reminder_phrase is None


# ---------------------------------------------------------------------------
# a Done sent again after a lost reply (ADR-0052)
# ---------------------------------------------------------------------------

REPEATS = [
    (Recurrence.DAILY, None, timedelta(days=1)),
    (Recurrence.WEEKLY, None, timedelta(days=7)),
    (Recurrence.EVERY_N_DAYS, 3, timedelta(days=3)),
]


def _routine_due_now(
    service: CommitmentService, recurrence: Recurrence, every: int | None
) -> CommitmentResponse:
    """A repeating commitment due a moment ago, with microseconds in its time."""
    due = datetime.now(UTC).replace(microsecond=123456) - timedelta(seconds=2)
    return service.create(
        UID,
        CommitmentCreate(text="Gym", due_at=due, recurrence=recurrence, repeat_every_days=every),
    )


def _done(occurrence: datetime | None) -> CommitmentUpdate:
    return CommitmentUpdate(status=CommitmentStatus.DONE, occurrence_due_at=occurrence)


@pytest.mark.parametrize(("recurrence", "every", "step"), REPEATS)
def test_a_done_sent_again_for_the_same_occurrence_changes_nothing(
    service: CommitmentService, recurrence: Recurrence, every: int | None, step: timedelta
) -> None:
    """The reply was lost, so the phone sends the same Done again."""
    created = _routine_due_now(service, recurrence, every)
    # The phone keeps times in whole milliseconds.
    sent = created.due_at.replace(microsecond=123000)

    first = service.update(UID, created.id, _done(sent))
    again = service.update(UID, created.id, _done(sent))

    assert first.due_at - created.due_at == step
    assert again == first
    assert again.times_done == 1


@pytest.mark.parametrize(("recurrence", "every", "step"), REPEATS)
def test_the_next_occurrence_can_still_be_done(
    service: CommitmentService, recurrence: Recurrence, every: int | None, step: timedelta
) -> None:
    created = _routine_due_now(service, recurrence, every)
    first = service.update(UID, created.id, _done(created.due_at))
    second = service.update(UID, created.id, _done(first.due_at))
    assert second.times_done == 2


def test_a_done_with_no_occurrence_works_as_before(service: CommitmentService) -> None:
    """Clients that don't send the occurrence keep working, repeats and all."""
    created = _routine_due_now(service, Recurrence.DAILY, None)
    service.update(UID, created.id, _done(None))
    assert service.update(UID, created.id, _done(None)).times_done == 2


def test_a_done_for_a_later_day_of_an_overdue_routine_counts(service: CommitmentService) -> None:
    """The phone answers today's nudge while the server still has yesterday's time."""
    created = _routine_due_now(service, Recurrence.DAILY, None)
    updated = service.update(UID, created.id, _done(created.due_at + timedelta(days=1)))
    assert updated.times_done == 1


def test_undo_then_done_again_counts(service: CommitmentService) -> None:
    """Undo puts the occurrence back, so finishing it a second time is real."""
    created = _routine_due_now(service, Recurrence.DAILY, None)
    service.update(UID, created.id, _done(created.due_at))
    undo = CommitmentUpdate(status=CommitmentStatus.OPEN, due_at=created.due_at, times_done=0)
    service.update(UID, created.id, undo)
    assert service.update(UID, created.id, _done(created.due_at)).times_done == 1


def test_a_one_off_ignores_the_occurrence(service: CommitmentService) -> None:
    """Closing a one-off twice is harmless, so its time never blocks a Done."""
    created = service.create(
        UID, CommitmentCreate(text="Call mom", due_at=datetime.now(UTC) + timedelta(hours=1))
    )
    updated = service.update(UID, created.id, _done(created.due_at - timedelta(hours=1)))
    assert updated.status == CommitmentStatus.DONE
