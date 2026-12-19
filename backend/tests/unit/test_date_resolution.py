"""
test_date_resolution.py — Which day a chat message means (ADR-0040):
tomorrow and its typos, the late-evening default, the day of a plan being
adjusted, any named day ahead, and dates the LLM put in a past year.
"""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.config import settings
from app.services.date_resolution import (
    asked_day,
    day_label,
    mentions_today,
    mentions_tomorrow,
    plan_target_date,
    roll_to_upcoming,
)

TORONTO = ZoneInfo("America/Toronto")
TODAY = date(2026, 12, 19)  # a Saturday
TOMORROW = TODAY + timedelta(days=1)


def _at(hour: int, minute: int = 0) -> datetime:
    return datetime.combine(TODAY, time(hour, minute), tzinfo=TORONTO)


@pytest.mark.parametrize(
    "message",
    [
        "I want to plan my tomorrow day",
        "plan my tomorrows day",
        "Yes for tomorrow",
        "I want to focus on tomorrow's plan",
        "plan tmrw",
        "gym tmr",
        "tomorow please",
        "Tommorow",
    ],
)
def test_mentions_tomorrow(message: str) -> None:
    assert mentions_tomorrow(message)


@pytest.mark.parametrize("message", ["plan my day", "tomato soup", "the day after", ""])
def test_does_not_mention_tomorrow(message: str) -> None:
    assert not mentions_tomorrow(message)


def test_mentions_today_unless_tomorrow_is_named() -> None:
    assert mentions_today("plan the rest of today")
    assert mentions_today("what should I do tonight")
    assert not mentions_today("today was long, plan tomorrow")


def test_today_or_tomorrow_asked_for_beats_a_disagreeing_intent_date() -> None:
    saturday = TODAY + timedelta(days=7)
    assert plan_target_date(saturday.isoformat(), "plan tomorrow", None, _at(10)) == TOMORROW
    assert plan_target_date(TODAY.isoformat(), "plan my tomorrow day", None, _at(22, 35)) == (
        TOMORROW
    )
    assert plan_target_date(TOMORROW.isoformat(), "plan tonight", None, _at(18)) == TODAY


def test_intent_date_is_used_when_the_message_names_no_day() -> None:
    saturday = TODAY + timedelta(days=7)
    assert plan_target_date(saturday.isoformat(), "yes, that day", None, _at(10)) == saturday


@pytest.mark.parametrize(
    "message",
    [
        "add 2 hours of studying, my exam is on Monday",
        "move gym later, I have a call at 5 today",
        "Yes for tomorrow",
    ],
)
def test_adjusting_a_pending_plan_keeps_its_day(message: str) -> None:
    """A day mentioned in passing, or the LLM's date, doesn't move a pending plan."""
    monday = TODAY + timedelta(days=2)
    for llm_date in (None, TODAY.isoformat(), monday.isoformat()):
        assert plan_target_date(llm_date, message, TOMORROW, _at(10)) == TOMORROW


def test_asking_to_plan_another_day_switches_a_pending_plan() -> None:
    saturday = TODAY + timedelta(days=7)
    assert plan_target_date(None, "actually plan today instead", TOMORROW, _at(10)) == TODAY
    assert plan_target_date(saturday.isoformat(), "plan Saturday", TOMORROW, _at(10)) == saturday


def test_dates_in_passing_are_left_to_the_intent_call() -> None:
    """No server reading of 'Dec 24' or '6 may': the LLM's day (here none) decides."""
    assert plan_target_date(None, "plan my day, the report is due Dec 24", None, _at(10)) == TODAY
    shift = "my shift at 6 may run late, plan my day"
    assert plan_target_date(None, shift, None, _at(10)) == TODAY
    llm_day = TODAY + timedelta(days=3)
    assert plan_target_date(llm_day.isoformat(), shift, None, _at(10)) == llm_day


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        ("I want to plan my tomorrow day", TOMORROW),
        ("I want to focus on tomorrow's plan", TOMORROW),
        ("Yes for tomorrow", TOMORROW),
        ("today was long, plan tomorrow", TOMORROW),
        ("plan the rest of today", TODAY),
        ("I have a call at 5 today", None),
        ("gym tomorrow", None),
        ("plan Monday", None),
    ],
)
def test_asked_day(message: str, expected: date | None) -> None:
    assert asked_day(message, TODAY, adjusting=False) == expected


@pytest.mark.parametrize(
    "message",
    [
        "Today's plan fell apart. Let's plan tomorrow",
        "I planned to study today but didn't, plan my tomorrow",
    ],
)
def test_tomorrow_asked_for_anywhere_beats_today_mentioned_earlier(message: str) -> None:
    """A today in an earlier clause doesn't outrank 'plan tomorrow', even over the LLM's date."""
    for llm_date in (None, TODAY.isoformat(), TOMORROW.isoformat()):
        assert plan_target_date(llm_date, message, None, _at(22, 35)) == TOMORROW


@pytest.mark.parametrize(
    "message", ["put reading at 9 tonight in the plan", "update the plan, gym at 6"]
)
def test_the_noun_plan_keeps_a_pending_plan_on_its_day(message: str) -> None:
    for llm_date in (None, TODAY.isoformat()):
        assert plan_target_date(llm_date, message, TOMORROW, _at(18)) == TOMORROW


@pytest.mark.parametrize(
    "message",
    [
        "plan tonight. I have a call for tomorrow at 9",
        "plan the rest of today, I need to prep for tomorrow's exam",
    ],
)
def test_asking_to_plan_today_beats_tomorrow_in_passing(message: str) -> None:
    for llm_date in (None, TODAY.isoformat()):
        assert plan_target_date(llm_date, message, None, _at(22, 35)) == TODAY


@pytest.mark.parametrize(
    "message",
    ["can you plan around my call at 5", "please plan gym before lunch", "plan in a nap"],
)
def test_plan_without_a_day_keeps_a_pending_plan_on_its_day(message: str) -> None:
    assert plan_target_date(TODAY.isoformat(), message, TOMORROW, _at(18)) == TOMORROW


@pytest.mark.parametrize(
    "message", ["plan Saturday", "plan for Dec 24", "plan next Friday", "plan on the 24th"]
)
def test_plan_with_a_named_day_takes_the_intent_date_over_a_pending_plan(message: str) -> None:
    target = TODAY + timedelta(days=5)
    assert plan_target_date(target.isoformat(), message, TOMORROW, _at(10)) == target


def test_asked_day_needs_the_word_plan_while_adjusting() -> None:
    assert asked_day("Yes for tomorrow", TODAY, adjusting=True) is None
    assert asked_day("switch to tomorrow's plan", TODAY, adjusting=True) == TOMORROW


def test_tomorrow_resolves_in_the_users_timezone_late_at_night() -> None:
    """22:35 in Toronto is already the next day in UTC: tomorrow is still the 20th."""
    assert plan_target_date(None, "Yes for tomorrow", None, _at(22, 35)) == TOMORROW


def test_no_day_named_is_today_in_the_daytime() -> None:
    assert plan_target_date(None, "plan my day", None, _at(9)) == TODAY


def test_no_day_named_is_tomorrow_in_the_evening() -> None:
    evening = _at(settings.day_plan_evening_hour)
    assert plan_target_date(None, "plan my day", None, evening) == TOMORROW
    assert plan_target_date(None, "plan my day", None, evening - timedelta(minutes=1)) == TODAY


def test_today_named_in_the_evening_stays_today() -> None:
    assert plan_target_date(None, "plan the rest of today", None, _at(21)) == TODAY


def test_adjusting_a_plan_keeps_its_day() -> None:
    saturday = TODAY + timedelta(days=7)
    assert plan_target_date(None, "move gym to 6", saturday, _at(10)) == saturday


def test_a_pending_plan_for_a_past_day_is_ignored() -> None:
    yesterday = TODAY - timedelta(days=1)
    assert plan_target_date(None, "move gym to 6", yesterday, _at(10)) == TODAY


def test_a_past_day_or_one_too_far_ahead_cannot_be_planned() -> None:
    yesterday = (TODAY - timedelta(days=1)).isoformat()
    too_far = (TODAY + timedelta(days=settings.day_plan_max_days_ahead + 1)).isoformat()
    assert plan_target_date(yesterday, "plan yesterday", None, _at(10)) is None
    assert plan_target_date(too_far, "plan that day", None, _at(10)) is None


def test_an_unreadable_plan_date_falls_back_to_the_message() -> None:
    assert plan_target_date("next Saturday", "plan tomorrow", None, _at(10)) == TOMORROW


def test_a_date_in_a_past_year_rolls_to_its_next_occurrence() -> None:
    """'Jan 15' said in December, written as this year's January, means next year."""
    assert plan_target_date("2026-01-15", "plan Jan 15", None, _at(10)) == date(2027, 1, 15)


@pytest.mark.parametrize(
    ("target", "expected"),
    [
        (date(2026, 1, 15), date(2027, 1, 15)),  # months back: next year
        (date(2026, 12, 15), date(2026, 12, 15)),  # days back: left alone
        (date(2026, 12, 24), date(2026, 12, 24)),  # upcoming: left alone
        (date(2024, 2, 29), date(2027, 3, 1)),  # leap day in a non-leap year
    ],
)
def test_roll_to_upcoming(target: date, expected: date) -> None:
    assert roll_to_upcoming(target, TODAY) == expected


@pytest.mark.parametrize(
    ("offset", "expected"),
    [
        (0, "today"),
        (1, "tomorrow"),
        (2, "Monday"),
        (6, "Friday"),
        (7, "Saturday, December 26"),
    ],
)
def test_day_label(offset: int, expected: str) -> None:
    assert day_label(TODAY + timedelta(days=offset), TODAY) == expected
