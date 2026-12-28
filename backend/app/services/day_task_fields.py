"""
day_task_fields.py — Lenient parsing of the day-task fields the chat LLM
returns (ADR-0047), so a malformed one never fails the whole turn.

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

logger = logging.getLogger(__name__)

# The hour prompts/chat.py tells the LLM to use for a date with no time.
_DEFAULT_HOUR = 9
_FOLLOW_UP_TEXT = re.compile(r"^follow[\s-]?up\b", re.IGNORECASE)
_NINE_OR_MORNING = re.compile(r"\b(0?9(:00)?\s*(am|a\.m\.)?|nine|morning)\b", re.IGNORECASE)
_NINE_DAYS = re.compile(r"\b(9|nine)\s+(days?|weeks?)\b", re.IGNORECASE)


def parse_due_on(raw: Any, today: date) -> date | None:
    """
    A raw LLM day as a date.

    Args:
        raw: What the LLM returned ('2026-05-16', null, ...).
        today: The user's local date.

    Returns:
        The day, moved up to today if it has passed; None if missing or not
        a date.
    """
    if not isinstance(raw, str) or not raw:
        return None
    try:
        parsed = date.fromisoformat(raw[:10])
    except ValueError:
        logger.warning("chat: invalid due_on dropped: %r", raw)
        return None
    return max(parsed, today)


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
        o'clock nor the morning.
    """
    local = due_at.astimezone(user_tz)
    if (local.hour, local.minute) != (_DEFAULT_HOUR, 0):
        return False
    return _NINE_OR_MORNING.search(_NINE_DAYS.sub("", message)) is None
