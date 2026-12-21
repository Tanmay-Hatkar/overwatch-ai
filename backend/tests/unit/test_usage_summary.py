"""
test_usage_summary.py — Unit tests for the pure daily usage aggregation (ADR-0036).
"""

from datetime import UTC, date, datetime, timedelta

from app.models.usage import UsageEventOut
from app.services.usage_summary import summarize_day

T0 = datetime(2026, 12, 16, 9, 0, tzinfo=UTC)
_seq = iter(range(10_000))


def ev(type_: str, minutes: int = 0, **props: object) -> UsageEventOut:
    at = T0 + timedelta(minutes=minutes)
    return UsageEventOut(
        id=f"evt-{next(_seq):06d}", type=type_, occurred_at=at, received_at=at, properties=props
    )


def summarize(events: list[UsageEventOut]):
    return summarize_day(events, date(2026, 12, 16), "UTC", True, 3)


def test_empty_day() -> None:
    s = summarize([])
    assert s.total_events == 0
    assert s.nudges.answered_rate is None
    assert s.nudges.median_response_ms is None
    assert s.chat.average_length is None
    assert s.errors.total == 0
    assert s.timeline == []


def test_app_opens_and_screens() -> None:
    s = summarize(
        [
            ev("app_opened", source="launch"),
            ev("app_opened", 5, source="foreground"),
            ev("app_opened", 6, source="foreground"),
            ev("screen_viewed", 1, screen="Today"),
            ev("screen_viewed", 2, screen="Chat"),
            ev("screen_viewed", 3, screen="Today"),
        ]
    )
    assert (s.app.opens, s.app.launches, s.app.foregrounds) == (3, 1, 2)
    assert s.app.screen_views == {"Chat": 1, "Today": 2}
    assert s.by_type == {"app_opened": 3, "screen_viewed": 3}


def test_nudge_rates_and_top_distractors() -> None:
    s = summarize(
        [
            ev("distraction_detected", package="com.instagram.android", block_id="b1"),
            ev("distraction_detected", package="com.instagram.android", block_id="b1"),
            ev("distraction_detected", package="com.reddit.frontpage", block_id="b1"),
            ev("distraction_detected", domain="youtube.com", block_id="b2"),
            ev("nudge_shown", block_id="b1"),
            ev("nudge_shown", block_id="b1"),
            ev("nudge_shown", block_id="b1"),
            ev("nudge_shown", block_id="b2"),
            ev("nudge_response", response="went_back", response_ms=1000),
            ev("nudge_response", response="snoozed", response_ms=3000),
            ev("nudge_response", response="ignored", response_ms=9000),
            ev("nudge_response", response="dismissed", response_ms=2000),
        ]
    )
    n = s.nudges
    assert n.distractions == 4 and n.shown == 4
    assert n.responses == {"dismissed": 1, "ignored": 1, "snoozed": 1, "went_back": 1}
    assert n.answered_rate == 0.5
    assert n.went_back_rate == 0.25
    assert n.median_response_ms == 2500
    assert [(t.name, t.count) for t in n.top_distractors] == [
        ("com.instagram.android", 2),
        ("com.reddit.frontpage", 1),
        ("youtube.com", 1),
    ]


def test_blocks_kept_moved_skipped_are_distinct_blocks() -> None:
    s = summarize(
        [
            ev("block_started", block_id="b1"),
            ev("block_started", block_id="b2"),
            ev("block_started", block_id="b3"),
            ev("block_moved", block_id="b1", minutes=30),
            ev("block_moved", block_id="b1", minutes=15),
            ev("block_completed", block_id="b1"),
            ev("block_ended", block_id="b1", done=True),
            ev("block_ended", block_id="b2", done=False),
            ev("block_skipped", block_id="b3", reason="deleted"),
            ev("block_edited", block_id="b2", fields="duration_minutes"),
            # completed later the same day: kept wins over the earlier skip
            ev("block_ended", block_id="b4", done=False),
            ev("block_completed", block_id="b4"),
        ]
    )
    b = s.blocks
    assert (b.started, b.ended, b.kept, b.moved, b.skipped, b.edited) == (3, 3, 2, 1, 2, 1)


def test_plans_chat_reminders() -> None:
    s = summarize(
        [
            ev("plan_created", source="chat"),
            ev("plan_created", source="manual"),
            ev("plan_created", source="chat"),
            ev("plan_changed", source="manual", fields="due_at"),
            ev("plan_deleted", source="manual"),
            ev("day_plan_proposed", blocks=6, tasks=3, adjusted=False),
            ev("day_plan_proposed", blocks=6, tasks=3, adjusted=True),
            ev("day_plan_confirmed", created=3, scheduled=0, skipped=0, source="button"),
            ev("chat_message_sent", length=10, ok=True),
            ev("chat_message_sent", length=21, ok=False),
            ev("reminder_delivered", kind="reminder"),
            ev("reminder_delivered", kind="stale_check"),
            ev("reminder_response", kind="reminder", action="done"),
            ev("reminder_scheduled", kind="task", step=0, fire_at_ms=1, exact=True),
            ev("reminder_scheduled", kind="ladder", step=1, fire_at_ms=2, exact=True),
            ev("reminder_scheduled", kind="ladder", step=2, fire_at_ms=3, exact=False),
            ev("timer_started", planned_minutes=60, source="nudge"),
            ev("timer_stopped", planned_minutes=60, actual_minutes=75, outcome="done"),
            ev("timer_stopped", actual_minutes=20, outcome="stopped"),
        ]
    )
    assert s.plans.created == {"chat": 2, "manual": 1}
    assert s.plans.changed == {"manual": 1}
    assert s.plans.deleted == 1
    assert (s.plans.day_plans_proposed, s.plans.day_plans_confirmed) == (2, 1)
    assert (s.chat.messages, s.chat.average_length, s.chat.failed) == (2, 15.5, 1)
    assert s.reminders.delivered == 2
    assert s.reminders.responses == {"done": 1}
    assert s.reminders.scheduled == 3
    assert (s.reminders.timers_started, s.reminders.timers_done) == (1, 1)
    assert (s.reminders.timer_planned_minutes, s.reminders.timer_actual_minutes) == (60, 95)


def test_errors_onboarding_permissions_timeline() -> None:
    events = [
        ev("onboarding_step", step="chat", index=0, action="viewed"),
        ev("permission_result", 1, permission="notifications", granted=False),
        ev("client_error", 2, kind="exception", message="boom", screen="Today", fatal=False),
        ev("api_error", 3, method="GET", endpoint="/focus/today", status=500, latency_ms=80),
        ev("api_error", 4, method="GET", endpoint="/focus/today", status=500, latency_ms=90),
        ev("api_error", 5, method="POST", endpoint="/chat", network=True, latency_ms=10),
        ev("native_error", 6, module="focus_guard", operation="setPlan", message="no ctx"),
    ]
    s = summarize(events)
    assert s.errors.total == 5
    assert s.errors.by_type == {"api_error": 3, "client_error": 1, "native_error": 1}
    assert [(i.name, i.count) for i in s.errors.top_api_failures] == [
        ("GET /focus/today -> 500", 2),
        ("POST /chat -> network", 1),
    ]
    assert s.errors.items[0].properties["message"] == "boom"
    assert [o.properties["step"] for o in s.onboarding] == ["chat"]
    assert s.permissions[0].properties == {"permission": "notifications", "granted": False}
    assert [t.type for t in s.timeline] == [e.type for e in events]
