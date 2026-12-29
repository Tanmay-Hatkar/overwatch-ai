"""
day_task_fields.py — Lenient parsing of the day-task fields the chat LLM
returns (ADR-0049), so a malformed one never fails the whole turn.

  parse_due_on()        a 'YYYY-MM-DD' day, never in the past
  parse_repeat_days()   N for "every N days", or None
  is_follow_up()        whether an added item is a follow-up
  is_unasked_time()     whether a time is the prompt's 9am default, not the
                        user's own words
"""

import logging
import re
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from app.models.commitment import MAX_REPEAT_DAYS, MIN_REPEAT_DAYS, CommitmentKind
from app.services.date_resolution import roll_to_upcoming

logger = logging.getLogger(__name__)

# The hour prompts/chat.py tells the LLM to use for a date with no time.
_DEFAULT_HOUR = 9
_FOLLOW_UP_TEXT = re.compile(r"^follow[\s-]?up\b", re.IGNORECASE)
_NINE_OR_MORNING = re.compile(r"\b(0?9(:?00)?\s*(am|a\.m\.|ish)?|nine|morning)\b", re.IGNORECASE)
_MONTH = (
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?"
    r"|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
)
# A nine or a morning that is no time to be reminded at: "9 days", "Jan 9",
# "9 January", "1/9", "2027-01-09", "this morning".
_NOT_A_TIME = re.compile(
    r"\b(?:9|nine)\s+(?:days?|weeks?)\b"
    rf"|\b{_MONTH}\.?\s+0?9\b(?!\s*(?::|[ap]\.?m\b))"
    rf"|(?<!\bat )\b0?9\s+(?:of\s+)?{_MONTH}\b"
    r"|\b\d{1,4}/\d{1,2}(?:/\d{2,4})?\b"
    r"|\b\d{4}-\d{2}-\d{2}\b"
    r"|\b(?:this|yesterday|good)\s+morning\b",
    re.IGNORECASE,
)
# A clock time said relative to another: "in an hour", "in 30 minutes", "an
# hour earlier", "push it back half an hour". Not a bare "later".
_CLOCK_SPAN = (
    r"(?:(?:about|around|just)\s+)?(?:(?:half\s+)?an?|a\s+(?:couple(?:\s+of)?|few|half)|half|\d+(?:\.\d+)?|one|two"
    r"|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty[\s-]five|ninety)"
    r"(?:\s+and\s+a\s+half)?[\s-]*(?:hours?|hrs?|h|minutes?|mins?)(?:\s+and\s+a\s+half)?"
)
_RELATIVE_TIME = re.compile(
    rf"\b(?:in|within|by|back|forward)\s+{_CLOCK_SPAN}\b"
    rf"|\b{_CLOCK_SPAN}\s+(?:earlier|later|sooner|before|from\s+now)\b",
    re.IGNORECASE,
)


def parse_due_on(raw: Any, today: date) -> date | None:
    """
    A raw LLM day as a date.

    Args:
        raw: What the LLM returned ('2026-05-16', null, ...).
        today: The user's local date.

    Returns:
        The day; a past year's date moved to its next occurrence, and one a
        few days back moved up to today. None if missing or not a date.
    """
    if not isinstance(raw, str) or not raw:
        return None
    try:
        parsed = date.fromisoformat(raw[:10])
    except ValueError:
        logger.warning("chat: invalid due_on dropped: %r", raw)
        return None
    return max(roll_to_upcoming(parsed, today), today)


def parse_repeat_days(raw: Any) -> int | None:
    """
    A raw LLM interval as a whole number of days.

    Args:
        raw: What the LLM returned (4, '4', null, ...).

    Returns:
        N within MIN_REPEAT_DAYS..MAX_REPEAT_DAYS, else None.
    """
    if raw is None or isinstance(raw, bool):
        return None
    try:
        days = int(raw)
    except (TypeError, ValueError):
        logger.warning("chat: invalid repeat_every_days dropped: %r", raw)
        return None
    if not MIN_REPEAT_DAYS <= days <= MAX_REPEAT_DAYS:
        logger.warning("chat: repeat_every_days out of range: %d", days)
        return None
    return days


def is_follow_up(text: str, kind: CommitmentKind | None) -> bool:
    """
    Whether an added item is a follow-up, even if the LLM missed the kind.

    Args:
        text: The item's text.
        kind: The kind the LLM gave it, if any.

    Returns:
        True for kind follow_up, or for "Follow up ..." saved as a plain todo
        or reminder. A follow-up meeting or appointment stays what it is.
    """
    if kind is CommitmentKind.FOLLOW_UP:
        return True
    plain = kind in (None, CommitmentKind.TODO, CommitmentKind.REMINDER)
    return plain and _FOLLOW_UP_TEXT.match(text) is not None


def is_unasked_time(due_at: datetime, message: str, user_tz: ZoneInfo) -> bool:
    """
    Whether a follow-up's time is only the 9am the LLM fills in by default.

    Args:
        due_at: The time the LLM returned.
        message: What the user said.
        user_tz: The user's timezone.

    Returns:
        True when it is 9:00 local and the message names neither nine
        o'clock, nor the morning, nor a relative time like "in an hour". A
        date with a 9 in it, or "this morning", names none of them.
    """
    local = due_at.astimezone(user_tz)
    if (local.hour, local.minute) != (_DEFAULT_HOUR, 0):
        return False
    if _RELATIVE_TIME.search(message):
        return False
    return _NINE_OR_MORNING.search(_NOT_A_TIME.sub("", message)) is None
