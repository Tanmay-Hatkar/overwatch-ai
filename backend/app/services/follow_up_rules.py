"""
follow_up_rules.py — Dates and questions for repeating day tasks (ADR-0047).

Pure rules, no I/O, no clock and no LLM: the caller passes the user's today.

  first_day()       the day a new task with no stated day lands on
  next_due()        when the next one is, once this one is finished
  questions_after() what to ask once, if the result looks odd

A question is only ever a suggestion. Each answer carries the change it
stands for, which the client sends if the user picks it; leaving the question
unanswered changes nothing.
"""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from app.config import settings
from app.models.commitment import (
    CommitmentKind,
    CommitmentResponse,
    CommitmentStatus,
    FollowUpAnswer,
    FollowUpQuestion,
    Recurrence,
)

_SUNDAY = 6


def day_label(day: date) -> str:
    """'Sunday, Jan 3' — how a question or reply names a day."""
    return f"{day.strftime('%A, %b')} {day.day}"


def interval_days(recurrence: Recurrence, repeat_every_days: int | None) -> int | None:
    """
    How many days apart a repeating task is.

    Args:
        recurrence: How it repeats.
        repeat_every_days: N, when it repeats every N days.

    Returns:
        The number of days, or None for a one-off.
    """
    if recurrence is Recurrence.EVERY_N_DAYS:
        return repeat_every_days
    return {Recurrence.DAILY: 1, Recurrence.WEEKLY: 7}.get(recurrence)


def first_day(kind: CommitmentKind | None, interval: int | None, today: date) -> date:
    """
    The day a task with no stated day or time starts on.

    A repeating follow-up starts one interval from today (the user has just
    applied, or just written); anything else starts today.

    Args:
        kind: What sort of item it is.
        interval: Days between repeats, or None for a one-off.
        today: The user's local date.

    Returns:
        The local day.
    """
    if kind is CommitmentKind.FOLLOW_UP and interval:
        return today + timedelta(days=interval)
    return today


def next_due(
    commitment: CommitmentResponse, today: date, user_tz: ZoneInfo
) -> tuple[datetime | None, date | None]:
    """
    When the next one is, for a day task or an every-N-days task just finished.

    Every N days counts from the day it was finished, so one done late moves
    the next one too; a time of day the user gave is kept on their local
    clock. A daily or weekly day task keeps its rhythm (a Monday stays a
    Monday), like timed daily and weekly items.

    Args:
        commitment: The task as it was before finishing. It repeats, and has
            a day, or repeats every N days.
        today: The user's local date.
        user_tz: The user's timezone.

    Returns:
        (due_at, due_on); exactly one is set.
    """
    interval = interval_days(commitment.recurrence, commitment.repeat_every_days)
    assert interval is not None
    if commitment.recurrence is Recurrence.EVERY_N_DAYS:
        day = today + timedelta(days=interval)
    else:
        assert commitment.due_on is not None
        day = commitment.due_on + timedelta(days=interval)
        while day <= today:
            day += timedelta(days=interval)
    if commitment.due_at is None:
        return None, day
    return _at_same_time(commitment.due_at, day, user_tz), None


def _at_same_time(due_at: datetime, day: date, user_tz: ZoneInfo) -> datetime:
    """`day` at the local clock time `due_at` has."""
    return datetime.combine(day, due_at.astimezone(user_tz).time(), tzinfo=user_tz)


def questions_after(
    commitment: CommitmentResponse, today: date, user_tz: ZoneInfo
) -> list[FollowUpQuestion]:
    """
    What is worth asking about a follow-up that was just added or finished.

    Args:
        commitment: The follow-up as it now is (its next day already set).
        today: The user's local date.
        user_tz: The user's timezone.

    Returns:
        The questions, in the order to ask them; usually none.
    """
    if commitment.kind is not CommitmentKind.FOLLOW_UP or commitment.status is not (
        CommitmentStatus.OPEN
    ):
        return []
    questions = [_no_reply_question(commitment), _sunday_question(commitment, today, user_tz)]
    return [q for q in questions if q is not None]


def _no_reply_question(commitment: CommitmentResponse) -> FollowUpQuestion | None:
    """Asked when the settings.follow_up_ask_after-th one is finished, and only then."""
    if commitment.times_done != settings.follow_up_ask_after:
        return None
    return FollowUpQuestion(
        kind="no_reply",
        text=(
            f"That's {commitment.times_done} times for “{commitment.text}” with no reply. "
            "Keep going, or let it go?"
        ),
        answers=[
            FollowUpAnswer(label="Keep going"),
            FollowUpAnswer(label="Let it go", changes={"status": CommitmentStatus.ABANDONED.value}),
        ],
    )


def _sunday_question(
    commitment: CommitmentResponse, today: date, user_tz: ZoneInfo
) -> FollowUpQuestion | None:
    """
    Asked when counting N days from today lands on a Sunday. A Sunday the
    user picked themselves is not questioned.
    """
    due_at, day = commitment.due_at, commitment.due_on
    if due_at is not None:
        day = due_at.astimezone(user_tz).date()
    if commitment.repeat_every_days is None or day is None or day.weekday() != _SUNDAY:
        return None
    if day != today + timedelta(days=commitment.repeat_every_days):
        return None
    monday = day + timedelta(days=1)
    changes = (
        {"due_on": monday.isoformat()}
        if due_at is None
        else {"due_at": _at_same_time(due_at, monday, user_tz).isoformat()}
    )
    return FollowUpQuestion(
        kind="sunday",
        text=f"The next “{commitment.text}” lands on {day_label(day)}. Move it to Monday?",
        answers=[
            FollowUpAnswer(label="Move to Monday", changes=changes),
            FollowUpAnswer(label="Keep Sunday"),
        ],
    )
