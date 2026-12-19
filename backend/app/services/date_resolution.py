"""
date_resolution.py — Which day a chat message means, in the user's timezone.

Pure helpers shared by chat and the day planner (ADR-0040, ADR-0042):

  plan_target_date()   the day a plan_day turn is for
  roll_to_upcoming()   a date the LLM wrote in a past year, moved to its next
                       occurrence ("Jan 15" said in December)
  mentions_tomorrow()  whether a message names tomorrow (typos included)
  named_day()          the one day a message names, resolved by the server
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
_WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
_WEEKDAY = re.compile(r"\b(" + "|".join(_WEEKDAYS) + r")(?:'?s)?\b", re.IGNORECASE)
_MONTHS = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}  # fmt: skip
_MONTH = (
    r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?"
    r"|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?"
)
_DAY = r"(\d{1,2})(?:st|nd|rd|th)?"
_MONTH_DAY = re.compile(
    rf"\b{_MONTH}\s+{_DAY}\b|\b{_DAY}\s+(?:of\s+)?{_MONTH}(?![a-z])", re.IGNORECASE
)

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


def _weekday_dates(message: str, today: date) -> set[date]:
    """Each weekday the message names, as the first such day after today."""
    days = set()
    for match in _WEEKDAY.finditer(message):
        ahead = (_WEEKDAYS.index(match.group(1).lower()) - today.weekday() - 1) % 7 + 1
        days.add(today + timedelta(days=ahead))
    return days


def _month_day_dates(message: str, today: date) -> set[date] | None:
    """Each 'Dec 24' / '24th of December' named, at its next occurrence; None if one isn't a date."""
    days = set()
    for match in _MONTH_DAY.finditer(message):
        month = _MONTHS[(match.group(1) or match.group(4)).lower()[:3]]
        day = int(match.group(2) or match.group(3))
        try:
            candidate = date(today.year, month, day)
            if candidate < today:
                candidate = date(today.year + 1, month, day)
        except ValueError:
            return None
        days.add(candidate)
    return days


def named_day(message: str, today: date) -> date | None:
    """
    The one day the message names, as the server reads it.

    Tomorrow (any spelling) wins over a today word ("today was long, plan
    tomorrow"); a weekday is the first such day after today; a month and
    day is its next occurrence.

    Args:
        message: What the user said.
        today: The user's current date.

    Returns:
        That day, or None when no day is named, the named days disagree,
        or one can't be read as a date.
    """
    text = message or ""
    days = _month_day_dates(text, today)
    if days is None:
        return None
    days |= _weekday_dates(text, today)
    if mentions_tomorrow(text):
        days.add(today + timedelta(days=1))
    elif mentions_today(text):
        days.add(today)
    return days.pop() if len(days) == 1 else None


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

    In order: the day the message names, as the server reads it (see
    named_day), even when the intent call's date disagrees; the date the
    intent call gave; the day of the plan being adjusted; and, with no day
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
    target = named_day(message, today)
    if target is None:
        parsed = _parse_iso_date(raw)
        target = roll_to_upcoming(parsed, today) if parsed is not None else None
    if target is not None:
        if today <= target <= today + timedelta(days=settings.day_plan_max_days_ahead):
            return target
        return None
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
