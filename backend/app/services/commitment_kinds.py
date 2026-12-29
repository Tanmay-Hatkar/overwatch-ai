"""
commitment_kinds.py — What a commitment's kind implies (ADR-0041).

A kind (todo, meeting, event, reminder, focus, routine, follow_up, alarm) comes from chat,
the planner or the edit form. These pure rules turn it into consistent
fields, so every path that saves a commitment gets the same defaults:

  infer_kind()    the kind of an item saved without one (old clients, rows
                  from before kinds): focus, else event if it has a length,
                  else todo — the same rule migration 018 back-filled with
  parse_kind()    a raw LLM value as a kind, or None
  kind_fields()   the (kind, duration_minutes, focus) a kind implies
  kind_noun()     how a reply names it: 'a meeting', 'a focus block'
"""

from typing import Any

from app.config import settings
from app.models.commitment import CommitmentKind

# Kinds that sit at a fixed time with other people or places: never guarded.
_UNGUARDED = {
    CommitmentKind.MEETING,
    CommitmentKind.EVENT,
    CommitmentKind.REMINDER,
    CommitmentKind.FOLLOW_UP,
    CommitmentKind.ALARM,
}

_NOUNS = {
    CommitmentKind.TODO: "a todo",
    CommitmentKind.MEETING: "a meeting",
    CommitmentKind.EVENT: "an event",
    CommitmentKind.REMINDER: "a reminder",
    CommitmentKind.FOCUS: "a focus block",
    CommitmentKind.ROUTINE: "a routine",
    CommitmentKind.FOLLOW_UP: "a follow-up",
    CommitmentKind.ALARM: "an alarm",
}


def infer_kind(focus: bool, duration_minutes: int | None) -> CommitmentKind:
    """
    The kind of an item that wasn't given one.

    Args:
        focus: Whether it is guarded.
        duration_minutes: Its length, if any.

    Returns:
        FOCUS if guarded, EVENT if it has a length, else TODO.
    """
    if focus:
        return CommitmentKind.FOCUS
    if duration_minutes:
        return CommitmentKind.EVENT
    return CommitmentKind.TODO


def parse_kind(raw: Any) -> CommitmentKind | None:
    """
    A raw LLM value as a kind; None when missing or not a known kind.

    Args:
        raw: What the LLM returned for kind ('meeting', 'Focus', null ...).

    Returns:
        The kind, or None.
    """
    if not isinstance(raw, str):
        return None
    try:
        return CommitmentKind(raw.strip().lower())
    except ValueError:
        return None


def _default_minutes(kind: CommitmentKind) -> int | None:
    """The length a timed item of this kind gets when none was given."""
    return {
        CommitmentKind.MEETING: settings.kind_meeting_default_minutes,
        CommitmentKind.EVENT: settings.kind_event_default_minutes,
        CommitmentKind.FOCUS: settings.kind_focus_default_minutes,
    }.get(kind)


def kind_fields(
    kind: CommitmentKind | None,
    has_time: bool,
    duration_minutes: int | None,
    focus: bool,
) -> tuple[CommitmentKind, int | None, bool]:
    """
    The fields a kind implies.

    A timed focus block is guarded; a meeting, event, reminder, follow-up or alarm never is. A
    timed meeting, event or focus block with no length gets the default
    length for its kind. Todos and routines keep what they were given. An
    alarm is a moment, so it has no length, and with no time to ring at it is
    a reminder (ADR-0050).

    Args:
        kind: The kind asked for, or None to infer it.
        has_time: Whether the item has a due_at.
        duration_minutes: The length given, if any.
        focus: Whether guarding was asked for.

    Returns:
        (kind, duration_minutes, focus) to save.
    """
    resolved = kind or infer_kind(focus, duration_minutes)
    if resolved is CommitmentKind.ALARM:
        return (resolved if has_time else CommitmentKind.REMINDER), None, False
    if resolved == CommitmentKind.FOCUS:
        focus = has_time  # the guard runs over a timed block only (ADR-0027)
    elif resolved in _UNGUARDED:
        focus = False
    if has_time and duration_minutes is None:
        duration_minutes = _default_minutes(resolved)
    return resolved, duration_minutes, focus


def kind_noun(kind: CommitmentKind) -> str:
    """
    How a reply names a kind: 'a meeting', 'an event', 'a focus block'.

    Args:
        kind: The kind.

    Returns:
        The noun phrase with its article.
    """
    return _NOUNS[kind]
