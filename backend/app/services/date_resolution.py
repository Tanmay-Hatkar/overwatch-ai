"""
date_resolution.py — Which day a chat message means, in the user's timezone.

Pure helpers shared by chat and the day planner (ADR-0040, ADR-0042):

  plan_target_date()   the day a plan_day turn is for
  roll_to_upcoming()   a date the LLM wrote in a past year, moved to its next
                       occurrence ("Jan 15" said in December)
  mentions_tomorrow()  whether a message names tomorrow (typos included)
  day_label()          'today', 'tomorrow', or the weekday / date, for replies

The LLM copies dates from a lookup table and usually gets them right; these
rules are the server's backstop for the cases it gets wrong or leaves out.
"""

import re
from datetime import date, datetime, timedelta

from app.config import settings

# "tomorrow" and the ways it gets typed or dictated: tmrw, tmr, tomorow,
# tommorow, 2moro, "tomorrows" ...
_TOMORROW = re.compile(
    r"\b(?:tomm?orr?ow|tmrw?|tmrrw|2morr?ow|2moro)(?:'?s)?\b",
    re.IGNORECASE,
)
_TODAY = re.compile(r"\b(?:today|tonight|this (?:morning|afternoon|evening))\b", re.IGNORECASE)

# A date more than this many days in the past is taken as an absolute date
# whose year the LLM got wrong, not a slip of a day or two.
_PAST_DAYS_BEFORE_ROLL = 7


def mentions_tomorrow(message: str) -> bool:
    """
    Whether the message names tomorrow ('tomorrow', 'tmrw', 'tomorrows').

    Args:
        message: What the user said.

    Returns:
        True if any spelling of tomorrow appears as a word.
    """
    return bool(_TOMORROW.search(message or ""))


def mentions_today(message: str) -> bool:
    """
    Whether the message names today ('today', 'tonight', 'this afternoon').

    Args:
        message: What the user said.

    Returns:
        True if today is named and tomorrow is not.
    """
    return bool(_TODAY.search(message or "")) and not mentions_tomorrow(message)


def roll_to_upcoming(target: date, today: date) -> date:
    """
    Move a date from a past year to its next occurrence.

    "Dec 24" or "Jan 15" said when that day has already gone by this year
    means next year's. A date only a few days back is left alone: that is
    a wrong relative day, not a wrong year, and the caller deals with it.

    Args:
        target: The date as parsed.
        today: The user's current date.

    Returns:
        target, or the same month and day in the first year it's upcoming.
    """
    if (today - target).days <= _PAST_DAYS_BEFORE_ROLL:
        return target
    for year in range(today.year, today.year + 2):
        try:
            candidate = target.replace(year=year)
        except ValueError:  # Feb 29 in a non-leap year
            candidate = date(year, 3, 1)
        if candidate >= today:
            return candidate
    return target


def _parse_iso_date(raw: str | None) -> date | None:
    """'YYYY-MM-DD' (or a datetime starting with one) as a date; None otherwise."""
    if not raw:
        return None
    try:
        return date.fromisoformat(raw.strip()[:10])
    except ValueError:
        return None


def plan_target_date(
    raw: str | None,
    message: str,
    pending_day: date | None,
    now_local: datetime,
) -> date | None:
    """
    The day a plan_day turn plans, in the user's timezone.

    In order: the date the intent call gave; tomorrow or today when the
    message names one; the day of the plan being adjusted; and, with no day
    named, today — or tomorrow from settings.day_plan_evening_hour on, when
    there's little of today left to plan.

    Args:
        raw: The intent call's plan_date ('YYYY-MM-DD'), or None.
        message: What the user said.
        pending_day: The day of the plan awaiting confirmation, if any.
        now_local: The current moment in the user's timezone.

    Returns:
        The day to plan, or None when the day asked for is in the past or
        further ahead than settings.day_plan_max_days_ahead.
    """
    today = now_local.date()
    parsed = _parse_iso_date(raw)
    if parsed is not None:
        target = roll_to_upcoming(parsed, today)
        if today <= target <= today + timedelta(days=settings.day_plan_max_days_ahead):
            return target
        return None
    if mentions_tomorrow(message):
        return today + timedelta(days=1)
    if mentions_today(message):
        return today
    if pending_day is not None and pending_day >= today:
        return pending_day
    if now_local.hour >= settings.day_plan_evening_hour:
        return today + timedelta(days=1)
    return today


def day_label(target: date, today: date) -> str:
    """
    How a reply names the planned day: 'today', 'tomorrow', 'Saturday'
    within the week, else 'Thursday, January 7'.

    Args:
        target: The planned day.
        today: The user's current date.

    Returns:
        A short spoken-friendly name for the day.
    """
    delta = (target - today).days
    if delta == 0:
        return "today"
    if delta == 1:
        return "tomorrow"
    if 1 < delta < 7:
        return target.strftime("%A")
    return f"{target.strftime('%A, %B')} {target.day}"
