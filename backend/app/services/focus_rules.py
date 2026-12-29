"""
focus_rules.py — Pure, deterministic focus rules (ADR-0029).

Two questions, answered without I/O, clocks, or an LLM, so the same
answer comes out every time for the same inputs:

  1. Which guarded blocks occur on a given local day?
     (`guarded_blocks_for_day`)
  2. Is this app or site distracting at time T, given that plan?
     (`is_distracting`)

The server uses (1) to build GET /focus/today. (2) is the reference
evaluator: clients port the same rule to the device, and the table-driven
tests here pin its behaviour.

The app also ports (1), for the days after today, in
mobile/src/lib/guardDays.js (ADR-0046): keep the two in step.
"""

from collections.abc import Iterable
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.models.commitment import CommitmentResponse, CommitmentStatus, Recurrence
from app.models.focus import (
    DistractionKind,
    DistractionTargetResponse,
    FocusTodayResponse,
    GuardedBlock,
    normalize_domain,
)


def _aware(dt: datetime) -> datetime:
    """Treat a naive datetime as UTC (same convention as to_user_date)."""
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def _is_guardable(commitment: CommitmentResponse) -> bool:
    """An open block with a start, a length, and the guard switched on."""
    return (
        commitment.status is CommitmentStatus.OPEN
        and commitment.focus
        and commitment.due_at is not None
        and commitment.duration_minutes is not None
    )


def _occurrence_days(commitment: CommitmentResponse, day: date, tz: ZoneInfo) -> list[date]:
    """
    Local start dates whose occurrence could overlap `day`.

    A block is at most 24 hours long, so only an occurrence starting
    yesterday or today can reach into today. A one-off has one start date.
    A recurring block repeats from its due date on (daily, or on the same
    weekday). It keeps repeating while it stays open, because recurring
    items only roll forward when completed (ADR-0015). Every N days counts
    from when it was done (ADR-0049), so only its set date is known.
    """
    assert commitment.due_at is not None
    first = _aware(commitment.due_at).astimezone(tz).date()
    if commitment.recurrence in (Recurrence.NONE, Recurrence.EVERY_N_DAYS):
        return [first]
    candidates = [day - timedelta(days=1), day]
    if commitment.recurrence is Recurrence.WEEKLY:
        candidates = [d for d in candidates if d.weekday() == first.weekday()]
    return [d for d in candidates if d >= first]


def _occurrence(commitment: CommitmentResponse, start_day: date, tz: ZoneInfo) -> GuardedBlock:
    """The block occurrence that starts on `start_day` at the usual local time."""
    assert commitment.due_at is not None and commitment.duration_minutes is not None
    due = _aware(commitment.due_at)
    local_due = due.astimezone(tz)
    if start_day == local_due.date():
        start = due
    else:
        start = datetime.combine(start_day, local_due.time(), tzinfo=tz)
    start = start.astimezone(UTC)
    return GuardedBlock(
        id=commitment.id,
        text=commitment.text,
        reminder_phrase=commitment.reminder_phrase,
        start=start,
        end=start + timedelta(minutes=commitment.duration_minutes),
    )


def day_window(day: date, tz: ZoneInfo) -> tuple[datetime, datetime]:
    """
    The local day [00:00, next 00:00) in `tz`, as UTC instants.

    Args:
        day: A calendar date in `tz`.
        tz: The user's zone.

    Returns:
        (start, end) as UTC-aware datetimes.
    """
    start = datetime.combine(day, time.min, tzinfo=tz)
    end = datetime.combine(day + timedelta(days=1), time.min, tzinfo=tz)
    return start.astimezone(UTC), end.astimezone(UTC)


def guarded_blocks_for_day(
    commitments: Iterable[CommitmentResponse], day: date, tz: ZoneInfo
) -> list[GuardedBlock]:
    """
    Every guarded block occurrence that overlaps the local `day`.

    Args:
        commitments: The user's commitments (any status; filtered here).
        day: The user's local date.
        tz: The user's zone.

    Returns:
        Occurrences sorted by start (then id), each overlapping `day`.
    """
    day_start, day_end = day_window(day, tz)
    blocks = [
        _occurrence(c, start_day, tz)
        for c in commitments
        if _is_guardable(c)
        for start_day in _occurrence_days(c, day, tz)
    ]
    overlapping = [b for b in blocks if b.start < day_end and b.end > day_start]
    return sorted(overlapping, key=lambda b: (b.start, str(b.id)))


def active_block(at: datetime, blocks: Iterable[GuardedBlock]) -> GuardedBlock | None:
    """
    The guarded block running at `at`, if any.

    A block covers [start, end): its first minute is guarded and the
    instant it ends is free. With overlapping blocks the earliest start wins.

    Args:
        at: The instant to check (naive = UTC).
        blocks: Candidate blocks.

    Returns:
        The running block, or None.
    """
    instant = _aware(at)
    running = [b for b in blocks if b.start <= instant < b.end]
    return min(running, key=lambda b: (b.start, str(b.id)), default=None)


def target_matches(kind: DistractionKind, observed: str, target: DistractionTargetResponse) -> bool:
    """
    Whether an observed app or host is covered by a distraction target.

    A web_domain target covers the domain and every subdomain
    ("youtube.com" covers "m.youtube.com", not "notyoutube.com"). An
    android_package target matches that exact package.

    Args:
        kind: What was observed.
        observed: The package id or host name seen on the device.
        target: A stored target.

    Returns:
        True if the target covers what was observed.
    """
    if kind is not target.kind:
        return False
    if kind is DistractionKind.ANDROID_PACKAGE:
        return observed.strip() == target.value
    host = normalize_domain(observed)
    return host == target.value or host.endswith("." + target.value)


def is_distracting(
    kind: DistractionKind, observed: str, at: datetime, plan: FocusTodayResponse
) -> bool:
    """
    Is this app or site a distraction at `at`, given today's plan?

    True only when a guarded block is running at `at` AND one of the
    user's targets covers what was observed. Outside guarded blocks
    nothing is a distraction: the app guards plans, not the user's whole day.

    Args:
        kind: What was observed (an Android package or a web host).
        observed: The package id or host name.
        at: The instant of the observation (naive = UTC).
        plan: The cached GET /focus/today payload.

    Returns:
        True if the observation should be nudged.
    """
    if active_block(at, plan.blocks) is None:
        return False
    return any(target_matches(kind, observed, t) for t in plan.targets)
