"""
usage_summary.py — Pure aggregation of one day's usage events (ADR-0036).

Turns a list of stored events into the daily summary the weekly usage
review reads: app opens and screens, nudge response rates, top
distractors, blocks kept vs moved vs skipped, plans, chat, reminders,
onboarding and permission steps, errors, and the full timeline.

Pure: no I/O, no clock. The service fetches the day's events and passes
them in, so tests can pin every number.
"""

from collections import Counter
from collections.abc import Iterable
from datetime import date
from statistics import median

from app.models.usage import (
    AppUsage,
    BlockSummary,
    ChatSummary,
    CountedItem,
    ErrorItem,
    ErrorSummary,
    NudgeResponse,
    NudgeSummary,
    PlanSummary,
    ReminderSummary,
    TimelineItem,
    UsageDaySummary,
    UsageEventOut,
    UsageEventType,
)

T = UsageEventType

# Nudge answers that are a real choice, as opposed to walking away.
_ANSWERED = {NudgeResponse.WENT_BACK.value, NudgeResponse.SNOOZED.value, NudgeResponse.MOVED.value}


def summarize_day(
    events: list[UsageEventOut], day: date, timezone: str, enabled: bool, top_n: int
) -> UsageDaySummary:
    """
    Aggregate one local day's events.

    Args:
        events: The day's events, oldest first.
        day: The local date they belong to.
        timezone: IANA zone the day was cut in.
        enabled: Whether the log is currently switched on.
        top_n: Rows in the "top" lists.

    Returns:
        The day's summary.
    """
    by_type = Counter(e.type for e in events)
    return UsageDaySummary(
        date=day,
        timezone=timezone,
        enabled=enabled,
        total_events=len(events),
        by_type=dict(sorted(by_type.items())),
        app=_app_usage(events),
        nudges=_nudges(events, top_n),
        blocks=_blocks(events),
        plans=_plans(events),
        chat=_chat(events),
        reminders=_reminders(events),
        onboarding=_timeline(_of(events, T.ONBOARDING_STEP)),
        permissions=_timeline(_of(events, T.PERMISSION_RESULT)),
        errors=_errors(events, top_n),
        timeline=_timeline(events),
    )


def _of(events: Iterable[UsageEventOut], *types: UsageEventType) -> list[UsageEventOut]:
    """The events of the given types, in order."""
    wanted = {t.value for t in types}
    return [e for e in events if e.type in wanted]


def _prop_counts(events: Iterable[UsageEventOut], key: str, default: str) -> dict[str, int]:
    """How often each value of property `key` occurs (missing -> default)."""
    counts = Counter(str(e.properties.get(key) or default) for e in events)
    return dict(sorted(counts.items()))


def _distinct_blocks(events: Iterable[UsageEventOut]) -> set[str]:
    """The block ids a set of events mentions."""
    return {str(e.properties["block_id"]) for e in events if e.properties.get("block_id")}


def _rate(part: int, whole: int) -> float | None:
    """part / whole rounded to 3 places, or None when there's nothing to divide."""
    return round(part / whole, 3) if whole else None


def _top(counter: Counter[str], top_n: int) -> list[CountedItem]:
    """The most common names, ties broken alphabetically."""
    ranked = sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))
    return [CountedItem(name=name, count=count) for name, count in ranked[:top_n]]


def _app_usage(events: list[UsageEventOut]) -> AppUsage:
    """Opens (launch vs back to foreground) and screens viewed."""
    opens = _of(events, T.APP_OPENED)
    sources = Counter(str(e.properties.get("source") or "launch") for e in opens)
    return AppUsage(
        opens=len(opens),
        launches=sources["launch"],
        foregrounds=sources["foreground"],
        screen_views=_prop_counts(_of(events, T.SCREEN_VIEWED), "screen", "unknown"),
    )


def _nudges(events: list[UsageEventOut], top_n: int) -> NudgeSummary:
    """Nudges shown, how they were answered, and what pulled the user away."""
    shown = len(_of(events, T.NUDGE_SHOWN))
    answers = _of(events, T.NUDGE_RESPONSE)
    responses = _prop_counts(answers, "response", "unknown")
    answered = sum(n for r, n in responses.items() if r in _ANSWERED)
    latencies = [
        int(e.properties["response_ms"])
        for e in answers
        if isinstance(e.properties.get("response_ms"), int | float)
    ]
    distractions = _of(events, T.DISTRACTION_DETECTED)
    targets = Counter(
        str(e.properties.get("package") or e.properties.get("domain") or "unknown")
        for e in distractions
    )
    return NudgeSummary(
        distractions=len(distractions),
        shown=shown,
        responses=responses,
        answered_rate=_rate(answered, shown),
        went_back_rate=_rate(responses.get(NudgeResponse.WENT_BACK.value, 0), shown),
        median_response_ms=int(median(latencies)) if latencies else None,
        top_distractors=_top(targets, top_n),
    )


def _blocks(events: list[UsageEventOut]) -> BlockSummary:
    """Distinct blocks per outcome; a block can be both moved and later kept."""
    ended = _of(events, T.BLOCK_ENDED)
    ended_done = [e for e in ended if e.properties.get("done") is True]
    ended_open = [e for e in ended if e.properties.get("done") is False]
    kept = _distinct_blocks(_of(events, T.BLOCK_COMPLETED)) | _distinct_blocks(ended_done)
    skipped = _distinct_blocks(_of(events, T.BLOCK_SKIPPED)) | _distinct_blocks(ended_open)
    return BlockSummary(
        started=len(_distinct_blocks(_of(events, T.BLOCK_STARTED))),
        ended=len(_distinct_blocks(ended)),
        kept=len(kept),
        moved=len(_distinct_blocks(_of(events, T.BLOCK_MOVED))),
        skipped=len(skipped - kept),
        edited=len(_distinct_blocks(_of(events, T.BLOCK_EDITED))),
    )


def _plans(events: list[UsageEventOut]) -> PlanSummary:
    """Plans created and changed, by source, and day plans proposed/locked in."""
    return PlanSummary(
        created=_prop_counts(_of(events, T.PLAN_CREATED), "source", "unknown"),
        changed=_prop_counts(_of(events, T.PLAN_CHANGED), "source", "unknown"),
        deleted=len(_of(events, T.PLAN_DELETED)),
        day_plans_proposed=len(_of(events, T.DAY_PLAN_PROPOSED)),
        day_plans_confirmed=len(_of(events, T.DAY_PLAN_CONFIRMED)),
    )


def _chat(events: list[UsageEventOut]) -> ChatSummary:
    """Messages sent, their average length, and how many failed."""
    sent = _of(events, T.CHAT_MESSAGE_SENT)
    lengths = [e.properties["length"] for e in sent if isinstance(e.properties.get("length"), int)]
    return ChatSummary(
        messages=len(sent),
        average_length=round(sum(lengths) / len(lengths), 1) if lengths else None,
        failed=sum(1 for e in sent if e.properties.get("ok") is False),
    )


def _reminders(events: list[UsageEventOut]) -> ReminderSummary:
    """Reminders scheduled and delivered, what was done with them, and task timers."""
    stopped = _of(events, T.TIMER_STOPPED)
    return ReminderSummary(
        scheduled=len(_of(events, T.REMINDER_SCHEDULED)),
        delivered=len(_of(events, T.REMINDER_DELIVERED)),
        responses=_prop_counts(_of(events, T.REMINDER_RESPONSE), "action", "unknown"),
        timers_started=len(_of(events, T.TIMER_STARTED)),
        timers_done=sum(1 for e in stopped if e.properties.get("outcome") == "done"),
        timer_planned_minutes=_int_sum(stopped, "planned_minutes"),
        timer_actual_minutes=_int_sum(stopped, "actual_minutes"),
    )


def _int_sum(events: list[UsageEventOut], key: str) -> int:
    """Sum of an integer property over events, skipping missing values."""
    return sum(
        v for e in events if isinstance(v := e.properties.get(key), int) and not isinstance(v, bool)
    )


def _errors(events: list[UsageEventOut], top_n: int) -> ErrorSummary:
    """Every error, plus the API endpoints that failed most."""
    errors = _of(events, T.CLIENT_ERROR, T.API_ERROR, T.NATIVE_ERROR)
    api = Counter(
        f"{e.properties.get('method') or '?'} {e.properties.get('endpoint') or '?'}"
        f" -> {e.properties.get('status') or 'network'}"
        for e in _of(errors, T.API_ERROR)
    )
    return ErrorSummary(
        total=len(errors),
        by_type=dict(sorted(Counter(e.type for e in errors).items())),
        top_api_failures=_top(api, top_n),
        items=[ErrorItem(at=e.occurred_at, type=e.type, properties=e.properties) for e in errors],
    )


def _timeline(events: Iterable[UsageEventOut]) -> list[TimelineItem]:
    """Events as timeline rows."""
    return [TimelineItem(at=e.occurred_at, type=e.type, properties=e.properties) for e in events]
