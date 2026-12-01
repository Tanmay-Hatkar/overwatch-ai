"""
timed_block_fields.py — Lenient parsing of the timed-block fields an LLM
emits (ADR-0027): `duration_minutes` and `focus`.

Shared by CommitmentParserService and ChatService so both pipelines apply
the same rules. Lenient on purpose, like reminder_lead_minutes: a bad
value is dropped with a warning rather than failing the whole capture,
because a commitment without a length is still useful, while a failed
capture loses the commitment entirely.
"""

import logging
from datetime import datetime

from app.models.commitment import MAX_DURATION_MINUTES

logger = logging.getLogger(__name__)


def parse_duration_minutes(raw: object, due_at: datetime | None) -> int | None:
    """
    Turn an LLM-emitted duration into a valid block length, or None.

    Args:
        raw: The `duration_minutes` value from the LLM's JSON (any type).
        due_at: The commitment's resolved start. A block needs a start, so
            a duration without one is dropped.

    Returns:
        Whole minutes in 1..MAX_DURATION_MINUTES, or None when absent,
        malformed, out of range, or there is no due_at.
    """
    if due_at is None or raw is None or raw == "" or isinstance(raw, bool):
        return None
    try:
        minutes = round(float(raw))
    except (ValueError, TypeError, OverflowError):
        logger.warning("LLM returned invalid duration_minutes, dropping: %r", raw)
        return None
    if not 1 <= minutes <= MAX_DURATION_MINUTES:
        logger.warning("LLM returned out-of-range duration_minutes, dropping: %r", raw)
        return None
    return minutes


def parse_focus(raw: object) -> bool:
    """
    Turn an LLM-emitted focus flag into a bool.

    Only an explicit yes counts: guarding a block is opt-in, so anything
    other than `true` (or the string "true") means unguarded.

    Args:
        raw: The `focus` value from the LLM's JSON (any type).

    Returns:
        True only for an explicit true; False otherwise.
    """
    if isinstance(raw, bool):
        return raw
    return isinstance(raw, str) and raw.strip().lower() == "true"
