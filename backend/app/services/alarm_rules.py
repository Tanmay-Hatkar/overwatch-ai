"""
alarm_rules.py — When an alarm rings, and how a reply says so (ADR-0050).

Pure rules, no I/O, no clock and no LLM: the caller passes the current moment.

  next_ring()          the first time an alarm rings from now on
  ring_after_done()    where a repeating alarm moves once it was stopped
  alarm_confirmation() "Alarm set for 8:00 AM tomorrow."

The confirmation is written here, from the saved alarm, and not by the LLM:
it must never name a day or time the phone won't ring at.
"""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.models.commitment import CommitmentResponse, Recurrence
from app.services.follow_up_rules import at_same_time, day_label
from app.services.timezone_utils import to_user_date


def next_ring(
    due_at: datetime, recurrence: Recurrence, now: datetime, user_tz: ZoneInfo
) -> datetime:
    """
    The alarm's time, or when that has passed the next such time.

    Args:
        due_at: The time asked for.
        recurrence: How it repeats; a weekly alarm keeps its weekday.
        now: The current moment.
        user_tz: The user's timezone; the time on their clock is kept.

    Returns:
        A moment after `now`.
    """
    if due_at > now:
        return due_at
    step = 7 if recurrence is Recurrence.WEEKLY else 1
    day = to_user_date(due_at, user_tz)
    behind = (to_user_date(now, user_tz) - day).days
    day += timedelta(days=behind // step * step)
    ring = at_same_time(due_at, day, user_tz)
    while ring <= now:
        day += timedelta(days=step)
        ring = at_same_time(due_at, day, user_tz)
    return ring


def ring_after_done(
    due_at: datetime, recurrence: Recurrence, now: datetime, user_tz: ZoneInfo
) -> datetime:
    """
    When a daily or weekly alarm rings next, once this one is finished.

    One already set for a later day stays, so ticking it off early skips no
    morning. A Stop sent again is dropped before this, by its occurrence
    (ADR-0052).

    Args:
        due_at: Its time before finishing.
        recurrence: DAILY or WEEKLY.
        now: The current moment.
        user_tz: The user's timezone.

    Returns:
        Its next time.
    """
    if to_user_date(due_at, user_tz) > to_user_date(now, user_tz):
        return due_at
    return next_ring(due_at, recurrence, max(now, due_at), user_tz)


def alarm_confirmation(alarms: list[CommitmentResponse], now: datetime, user_tz: ZoneInfo) -> str:
    """
    What chat says once alarms are saved.

    Args:
        alarms: The saved alarms, at least one.
        now: The current moment.
        user_tz: The user's timezone.

    Returns:
        "Alarm set for 8:00 AM tomorrow.", or one sentence naming them all.
    """
    times = [_when(alarm, now, user_tz) for alarm in alarms]
    if len(times) == 1:
        return f"Alarm set for {times[0]}."
    return f"Alarms set for {', '.join(times[:-1])} and {times[-1]}."


def _when(alarm: CommitmentResponse, now: datetime, user_tz: ZoneInfo) -> str:
    """'8:00 AM tomorrow', '8:00 AM every day from tomorrow'."""
    assert alarm.due_at is not None
    clock = alarm.due_at.astimezone(user_tz).strftime("%I:%M %p").lstrip("0")
    day = to_user_date(alarm.due_at, user_tz)
    days_off = (day - to_user_date(now, user_tz)).days
    name = {0: "today", 1: "tomorrow"}.get(days_off, day_label(day))
    if alarm.recurrence is Recurrence.DAILY:
        return f"{clock} every day, starting {name}"
    if alarm.recurrence is Recurrence.WEEKLY:
        return f"{clock} every {day.strftime('%A')}, starting {name}"
    if alarm.repeat_every_days:
        return f"{clock} every {alarm.repeat_every_days} days, starting {name}"
    return f"{clock} {name}" if days_off in (0, 1) else f"{clock} on {name}"
