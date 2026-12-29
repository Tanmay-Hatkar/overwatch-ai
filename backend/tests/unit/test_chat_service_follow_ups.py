"""
test_chat_service_follow_ups.py — Follow-ups in chat (ADR-0049).

The LLM is mocked at the chat_service import site, as in test_chat_service.py;
the dates, the questions and the guards around the LLM's output are real.
"""

import json
from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.database import Connection
from app.models.chat import ChatRequest, ChatResponse
from app.models.commitment import (
    CommitmentCreate,
    CommitmentKind,
    CommitmentResponse,
    CommitmentStatus,
    CommitmentUpdate,
    Recurrence,
)
from app.repositories.commitment_repository import CommitmentRepository
from app.repositories.conversation_repository import ConversationRepository
from app.services.briefing_service import BriefingService
from app.services.chat_service import ChatService
from app.services.commitment_service import CommitmentService
from app.services.reflection_service import ReflectionService
from tests import pg

LLM = "app.services.chat_service.call_llm"
UID = uuid4()
TZ = ZoneInfo("America/Toronto")


def _next_weekday(weekday: int) -> datetime:
    """10am Toronto on the next such weekday at least 2 days off (due_at must be ahead of now)."""
    day = datetime.now(TZ).date() + timedelta(days=2)
    day += timedelta(days=(weekday - day.weekday()) % 7)
    return datetime(day.year, day.month, day.day, 10, 0, tzinfo=TZ)


MONDAY = _next_weekday(0)


class Harness:
    """ChatService over the test database, at a chosen local time."""

    def __init__(self, conn: Connection) -> None:
        self.now = MONDAY
        self.service = CommitmentService(CommitmentRepository(conn), clock=lambda: self.now)
        self.history = ConversationRepository(conn)
        self.chat = ChatService(
            self.service, None, self.history, clock=lambda: self.now.astimezone(UTC)
        )
        self.prompt = ""

    @property
    def today(self) -> date:
        return self.now.date()

    def say(self, message: str, **llm: object) -> ChatResponse:
        raw = json.dumps({"reply": "Ok.", **llm})
        with patch(LLM, return_value=raw) as call:
            response = self.chat.handle(
                UID, ChatRequest(message=message, timezone="America/Toronto")
            )
        self.prompt = call.call_args.kwargs["user_prompt"]
        return response

    def add(self, message: str, **llm: object) -> ChatResponse:
        fields = {"text": "Follow up with Acme", "kind": "follow_up", **llm}
        return self.say(message, intent="add_commitment", **fields)

    def close(self, message: str, action: str, *targets: CommitmentResponse) -> ChatResponse:
        ids = [str(c.id) for c in targets]
        return self.say(
            message, intent="close_commitment", target_commitment_ids=ids, close_action=action
        )


@pytest.fixture
def h(db_connection: Connection) -> Harness:
    pg.insert_user(db_connection, UID)
    return Harness(db_connection)


def test_follow_up_every_4_days(h: Harness) -> None:
    result = h.add("Applied to Acme, follow up every 4 days", repeat_every_days=4)
    c = result.commitment
    assert c is not None
    assert (c.text, c.kind) == ("Follow up with Acme", CommitmentKind.FOLLOW_UP)
    assert (c.due_on, c.due_at) == (h.today + timedelta(days=4), None)
    assert result.reply.startswith("Ok. First one: Friday, ")
    assert result.follow_ups == []


def test_the_sunday_question_ends_the_reply_and_is_kept_in_history(h: Harness) -> None:
    h.now = MONDAY + timedelta(days=2)
    result = h.add("follow up with Acme every 4 days", repeat_every_days=4)
    assert result.reply.endswith("Move it to Monday?")
    assert "First one" not in result.reply  # the question already names the day
    assert [c.id for c in result.follow_ups] == [result.commitment.id]
    assert h.history.recent(UID, limit=1)[0].content == result.reply
    # Unanswered, nothing moves, and the next message isn't asked again.
    later = h.say("hey", intent="general")
    assert later.follow_ups == []
    assert h.service.get(UID, result.commitment.id).due_on.weekday() == 6


def test_typing_the_answer_moves_it_to_monday(h: Harness) -> None:
    h.now = MONDAY + timedelta(days=2)
    c = h.add("follow up with Acme every 4 days", repeat_every_days=4).commitment
    monday = c.due_on + timedelta(days=1)
    moved = h.say(
        "yes, Monday",
        intent="modify_commitment",
        target_commitment_id=str(c.id),
        due_on=monday.isoformat(),
    )
    assert (moved.commitment.due_on, moved.commitment.due_at) == (monday, None)


def test_the_default_9am_is_not_a_time_the_user_gave(h: Harness) -> None:
    friday = h.today + timedelta(days=4)
    result = h.add("remind me to follow up with Acme on Friday", due_at=f"{friday}T09:00:00")
    assert (result.commitment.due_on, result.commitment.due_at) == (friday, None)


@pytest.mark.parametrize(
    ("message", "hour"),
    [
        ("follow up with Acme Friday at 9", 9),
        ("follow up with Acme Friday 9ish", 9),
        ("follow up with Acme Friday at 0900", 9),
        ("follow up with Acme Friday 3pm", 15),
    ],
)
def test_a_time_the_user_gave_is_kept(h: Harness, message: str, hour: int) -> None:
    friday = h.today + timedelta(days=4)
    c = h.add(message, due_at=f"{friday}T{hour:02d}:00:00").commitment
    assert c.due_at == datetime(friday.year, friday.month, friday.day, hour, tzinfo=TZ)
    assert c.due_on is None


def test_every_9_days_is_not_9_oclock(h: Harness) -> None:
    day = h.today + timedelta(days=9)
    c = h.add(
        "follow up with Acme every 9 days", due_at=f"{day}T09:00:00", repeat_every_days=9
    ).commitment
    assert (c.due_on, c.due_at) == (day, None)


@pytest.mark.parametrize(
    "message",
    [
        "follow up with Acme on Jan 9",
        "follow up with Acme on January 9, 2027",
        "follow up with Acme on 9 January",
        "follow up with Acme on 1/9",
        "follow up with Acme on 2027-01-09",
        "applied to Acme this morning, follow up Friday",
    ],
)
def test_a_date_or_a_past_morning_is_not_9_oclock(h: Harness, message: str) -> None:
    friday = h.today + timedelta(days=4)
    c = h.add(message, due_at=f"{friday}T09:00:00").commitment
    assert (c.due_on, c.due_at) == (friday, None)
    later = friday + timedelta(days=3)
    moved = h.say(
        message,
        intent="modify_commitment",
        target_commitment_id=str(c.id),
        due_at=f"{later}T09:00:00",
    ).commitment
    assert (moved.due_on, moved.due_at) == (later, None)


@pytest.mark.parametrize(
    "message",
    [
        "follow up with Acme Jan 9 at 9",
        "follow up with Acme on Jan 5 9am",
        "follow up with Acme at 9 Jan 5",
        "applied this morning, follow up Friday morning",
    ],
)
def test_nine_oclock_beside_a_date_is_kept(h: Harness, message: str) -> None:
    friday = h.today + timedelta(days=4)
    c = h.add(message, due_at=f"{friday}T09:00:00").commitment
    assert c.due_at == datetime(friday.year, friday.month, friday.day, 9, tzinfo=TZ)


def _freeze(monkeypatch: pytest.MonkeyPatch, now: datetime) -> None:
    """Make chat's own "now", which past times are clamped to, the given moment."""

    class Frozen(datetime):
        @classmethod
        def now(cls, tz: ZoneInfo | None = None) -> datetime:
            return now.astimezone(tz)

    monkeypatch.setattr("app.services.chat_service.datetime", Frozen)


def test_the_default_9am_today_is_not_a_time_once_it_has_passed(
    h: Harness, monkeypatch: pytest.MonkeyPatch
) -> None:
    h.now = MONDAY.replace(hour=14)
    _freeze(monkeypatch, h.now)
    nine = f"{h.today}T09:00:00"
    added = h.add("remind me to follow up with Acme today", due_at=nine).commitment
    assert (added.due_on, added.due_at) == (h.today, None)

    later = h.add("x", text="Follow up with Globex", repeat_every_days=4).commitment
    moved = h.say(
        "move Globex to today",
        intent="modify_commitment",
        target_commitment_id=str(later.id),
        due_at=nine,
    ).commitment
    assert (moved.due_on, moved.due_at) == (h.today, None)


def test_a_past_time_the_user_gave_still_becomes_now(
    h: Harness, monkeypatch: pytest.MonkeyPatch
) -> None:
    h.now = MONDAY.replace(hour=14)
    _freeze(monkeypatch, h.now)
    c = h.add("follow up with Acme today at 9am", due_at=f"{h.today}T09:00:00").commitment
    assert (c.due_at, c.due_on) == (h.now, None)


@pytest.mark.parametrize("llm", [{"due_on": "2099-03-09"}, {"due_at": "2099-03-09T09:00:00"}])
def test_moving_a_timed_one_by_day_keeps_its_time(h: Harness, llm: dict) -> None:
    # Toronto's clocks go forward on 2099-03-08, between the two days.
    c = h.service.create(
        UID,
        CommitmentCreate(
            text="Follow up with Acme",
            kind=CommitmentKind.FOLLOW_UP,
            due_at=datetime(2099, 3, 6, 9, 30, tzinfo=TZ),
            repeat_every_days=4,
            duration_minutes=20,
            reminder_lead_minutes=10,
        ),
        TZ,
    )
    moved = h.say(
        "move it to Monday", intent="modify_commitment", target_commitment_id=str(c.id), **llm
    ).commitment
    assert moved.due_at == datetime(2099, 3, 9, 9, 30, tzinfo=TZ)
    assert (moved.due_on, moved.duration_minutes, moved.reminder_lead_minutes) == (None, 20, 10)


@pytest.mark.parametrize("named_day", [None, "due_on", "due_at"])
def test_asking_for_no_time_leaves_only_the_day(h: Harness, named_day: str | None) -> None:
    ten = MONDAY + timedelta(days=4)
    c = h.service.create(
        UID,
        CommitmentCreate(
            text="Follow up with Acme",
            kind=CommitmentKind.FOLLOW_UP,
            due_at=ten,
            duration_minutes=20,
            reminder_lead_minutes=10,
            reminder_phrase="You said you'd follow up at 10",
        ),
        TZ,
    )
    day = ten.date() + timedelta(days=3 if named_day else 0)
    named = {"due_on": f"{day}", "due_at": f"{day}T10:00:00"}
    changed = h.say(
        "no time on the Acme one",
        intent="modify_commitment",
        target_commitment_id=str(c.id),
        clear_time=True,
        **({named_day: named[named_day]} if named_day else {}),
    ).commitment
    assert (changed.due_on, changed.due_at) == (day, None)
    assert (changed.duration_minutes, changed.reminder_lead_minutes) == (None, 0)
    assert changed.reminder_phrase is None


def test_a_meeting_never_loses_its_time_to_clear_time(h: Harness) -> None:
    c = h.service.create(
        UID,
        CommitmentCreate(text="Meet Sam", kind=CommitmentKind.MEETING, due_at=MONDAY),
        TZ,
    )
    kept = h.say(
        "don't remind me about Sam",
        intent="modify_commitment",
        target_commitment_id=str(c.id),
        clear_time=True,
    ).commitment
    assert (kept.due_at, kept.due_on) == (MONDAY, None)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("2026-01-04", date(2027, 1, 4)), ("2026-12-27", date(2026, 12, 29))],
)
def test_a_day_in_a_past_year_is_its_next_one(h: Harness, raw: str, expected: date) -> None:
    h.now = datetime(2026, 12, 29, 10, tzinfo=TZ)
    c = h.add("follow up with Acme on that day", due_on=raw).commitment
    assert c.due_on == expected
    other = h.add("x", text="Follow up with Globex", repeat_every_days=4).commitment
    moved = h.say(
        "move Globex to that day",
        intent="modify_commitment",
        target_commitment_id=str(other.id),
        due_on=raw,
    ).commitment
    assert moved.due_on == expected


def test_a_timed_one_can_be_made_an_hour_earlier(h: Harness) -> None:
    ten = MONDAY + timedelta(days=4)
    c = h.add("follow up with Acme Friday at 10", due_at=f"{ten.date()}T10:00:00").commitment
    assert c.due_at == ten
    for message in ("make it an hour earlier", "start it at the same time as standup"):
        h.service.update(UID, c.id, CommitmentUpdate(due_at=ten), TZ)
        moved = h.say(
            message,
            intent="modify_commitment",
            target_commitment_id=str(c.id),
            due_at=f"{ten.date()}T09:00:00",
        ).commitment
        assert moved.due_at == ten.replace(hour=9)


@pytest.mark.parametrize(
    "when",
    [
        "in an hour",
        "in 60 minutes",
        "in about an hour",
        "in around an hour",
        "in just an hour",
        "in 1h",
        "within an hour",
        "in a couple hours",
        "an hour before the call",
    ],
)
def test_in_an_hour_is_a_time_the_user_gave(h: Harness, when: str) -> None:
    h.now = MONDAY.replace(hour=8)
    nine = MONDAY.replace(hour=9)
    llm = {"due_at": f"{h.today}T09:00:00"}
    added = h.add(f"follow up with Acme {when}", **llm).commitment
    assert (added.due_at, added.due_on) == (nine, None)

    day_task = h.add("x", text="Follow up with Globex", repeat_every_days=4).commitment
    moved = h.say(
        f"do Globex {when}",
        intent="modify_commitment",
        target_commitment_id=str(day_task.id),
        **llm,
    ).commitment
    assert (moved.due_at, moved.due_on) == (nine, None)


@pytest.mark.parametrize(
    "message",
    ["follow up with Acme later this week", "follow up with Acme on Friday for 30 minutes"],
)
def test_a_bare_later_or_a_length_is_not_a_time(h: Harness, message: str) -> None:
    friday = h.today + timedelta(days=4)
    c = h.add(message, due_at=f"{friday}T09:00:00").commitment
    assert (c.due_on, c.due_at) == (friday, None)


@pytest.mark.parametrize(
    ("message", "llm"),
    [
        ("make that a follow-up for Friday", {"kind": "follow_up"}),
        ("repeat that every 3 days starting Friday", {"repeat_every_days": 3}),
    ],
)
def test_what_an_edit_makes_a_day_task_gets_no_default_time(
    h: Harness, message: str, llm: dict
) -> None:
    friday = h.today + timedelta(days=4)
    todo = h.service.create(UID, CommitmentCreate(text="Email Sam"), TZ)

    def edit(said: str, hour: str) -> CommitmentResponse:
        return h.say(
            said,
            intent="modify_commitment",
            target_commitment_id=str(todo.id),
            due_at=f"{friday}T{hour}:00:00",
            **llm,
        ).commitment

    changed = edit(message, "09")
    assert (changed.due_on, changed.due_at) == (friday, None)
    timed = edit(f"{message} at 3pm", "15")
    assert timed.due_at == datetime(friday.year, friday.month, friday.day, 15, tzinfo=TZ)


def test_an_added_repeat_gets_no_default_time_either(h: Harness) -> None:
    friday = h.today + timedelta(days=4)
    c = h.add(
        "water the plants every 3 days starting Friday",
        text="Water the plants",
        kind="todo",
        repeat_every_days=3,
        due_at=f"{friday}T09:00:00",
    ).commitment
    assert (c.due_on, c.due_at) == (friday, None)


def test_follow_up_text_saved_as_a_reminder_is_still_a_follow_up(h: Harness) -> None:
    c = h.add("remind me to follow up with Acme", kind="reminder").commitment
    assert (c.kind, c.due_on) == (CommitmentKind.FOLLOW_UP, h.today)


def test_a_follow_up_meeting_stays_a_meeting(h: Harness) -> None:
    day = h.today + timedelta(days=1)
    c = h.add(
        "follow-up meeting with Sam tomorrow at 9",
        text="Follow-up meeting with Sam",
        kind="meeting",
        due_at=f"{day}T09:00:00",
    ).commitment
    assert c.kind == CommitmentKind.MEETING
    assert c.due_at is not None


@pytest.mark.parametrize("bad", [0, 1, 61, "soon", True, None])
def test_an_unusable_interval_is_added_once(h: Harness, bad: object) -> None:
    c = h.add("follow up with Acme", repeat_every_days=bad).commitment
    assert (c.recurrence, c.repeat_every_days) == (Recurrence.NONE, None)


@pytest.mark.parametrize("bad", ["Friday", 7, ""])
def test_a_malformed_day_falls_back_to_today(h: Harness, bad: object) -> None:
    assert h.add("follow up with Acme", due_on=bad).commitment.due_on == h.today


def test_followed_up_in_chat_names_the_next_day(h: Harness) -> None:
    c = h.add("x", repeat_every_days=4).commitment
    h.now = MONDAY + timedelta(days=5)  # Saturday, a day late
    result = h.close("followed up with Acme", "done", c)
    assert result.reply.startswith("Ok. Next one: Wednesday, ")
    assert result.closed[0].due_on == c.due_on  # as it was, for Undo
    assert h.service.get(UID, c.id).due_on == h.today + timedelta(days=4)


def test_the_third_one_with_no_reply_asks(h: Harness) -> None:
    c = h.add("x", repeat_every_days=7).commitment
    for _ in range(2):
        assert h.close("done", "done", c).follow_ups == []
    result = h.close("followed up with Acme", "done", c)
    assert result.reply.endswith("Keep going, or let it go?")
    assert [q.kind for q in result.follow_ups[0].follow_up_questions] == ["no_reply"]
    assert h.service.get(UID, c.id).status == CommitmentStatus.OPEN


def test_acme_replied_ends_the_series_and_undo_brings_it_back(h: Harness) -> None:
    c = h.add("x", repeat_every_days=4).commitment
    c = h.service.update(UID, c.id, CommitmentUpdate(status=CommitmentStatus.DONE), TZ)
    result = h.close("Acme replied!", "abandoned", c)
    assert h.service.list(UID, status=CommitmentStatus.OPEN) == []
    assert (result.reply, result.follow_ups) == ("Ok.", [])
    before = result.closed[0]
    undo = CommitmentUpdate(
        status=CommitmentStatus.OPEN, due_on=before.due_on, times_done=before.times_done
    )
    back = h.service.update(UID, c.id, undo, TZ)
    assert (back.due_on, back.times_done, back.repeat_every_days) == (c.due_on, 1, 4)


def test_two_finished_in_one_message_are_both_named(h: Harness) -> None:
    a = h.add("x", repeat_every_days=4).commitment
    b = h.add("x", text="Follow up with Globex", repeat_every_days=3).commitment
    reply = h.close("followed up with both", "done", a, b).reply
    assert "Next “Follow up with Acme”: Friday" in reply
    assert "Next “Follow up with Globex”: Thursday" in reply


def test_the_prompt_lists_a_day_task_by_its_day(h: Harness) -> None:
    c = h.add("x", repeat_every_days=4).commitment
    h.now = MONDAY + timedelta(days=4)
    h.say("what's on today?", intent="query")
    line = f'id={c.id} "Follow up with Acme" on {c.due_on} (a day, no time)'
    assert f"{line}, repeat_every_days=4, done 0 times, kind=follow_up" in h.prompt
    assert "Open commitments (1):\n  - Follow up with Acme\n" in h.prompt
    h.now += timedelta(days=1)
    h.say("and now?", intent="query")
    assert "Overdue commitments (1):\n  - Follow up with Acme\n" in h.prompt


def test_moving_a_day_task_keeps_it_without_a_time(h: Harness) -> None:
    c = h.add("x", repeat_every_days=4).commitment
    day = h.today + timedelta(days=8)
    moved = h.say(
        "move it to next Tuesday",
        intent="modify_commitment",
        target_commitment_id=str(c.id),
        due_at=f"{day}T09:00:00",
    ).commitment
    assert (moved.due_on, moved.due_at) == (day, None)


def test_changing_the_interval(h: Harness) -> None:
    c = h.add("x", repeat_every_days=4).commitment
    changed = h.say(
        "make it every 7 days",
        intent="modify_commitment",
        target_commitment_id=str(c.id),
        repeat_every_days=7,
    ).commitment
    assert (changed.repeat_every_days, changed.due_on) == (7, c.due_on)


def test_the_morning_brief_shows_it_only_from_its_day(
    h: Harness, db_connection: Connection
) -> None:
    c = h.add("x", repeat_every_days=4).commitment
    brief = BriefingService(h.service, None)
    buckets = [
        [len(b) for b in brief._bucket_commitments(UID, c.due_on + timedelta(days=d), TZ)]
        for d in (-1, 0, 1)
    ]
    assert buckets == [[0, 0, 0], [1, 0, 0], [0, 1, 0]]


def _reflection_counts(h: Harness) -> list[int]:
    """[done, open, abandoned] in the reflection for the harness's local day."""
    reflection = ReflectionService(h.service, None)
    return [len(b) for b in reflection._bucket_commitments(UID, h.today, TZ)]


def test_the_reflection_counts_one_only_on_the_day_it_was_finished(h: Harness) -> None:
    c = h.add("x", repeat_every_days=14).commitment
    assert _reflection_counts(h) == [0, 0, 0]
    h.close("followed up", "done", c)
    assert _reflection_counts(h) == [1, 0, 0]
    h.now += timedelta(days=1)
    assert _reflection_counts(h) == [0, 0, 0]


@pytest.mark.parametrize(
    "changes",
    [{"due_on": date(2099, 1, 5)}, {"text": "Email Acme"}, {"repeat_every_days": 7}],
)
def test_the_reflection_does_not_count_a_changed_one(h: Harness, changes: dict) -> None:
    h.now = datetime.now(TZ)  # updated_at is the real clock's
    finished_on = h.today - timedelta(days=3)
    c = h.add("x", repeat_every_days=4).commitment
    h.now -= timedelta(days=3)
    h.close("followed up", "done", c)
    h.now += timedelta(days=3)
    changed = h.service.update(UID, c.id, CommitmentUpdate(**changes), TZ)
    assert (changed.times_done, changed.last_done_on) == (1, finished_on)
    assert _reflection_counts(h) == [0, 0, 0]


@pytest.mark.parametrize("finished_before", [False, True])
def test_the_reflection_does_not_count_an_undone_finish(h: Harness, finished_before: bool) -> None:
    c = h.add("x", repeat_every_days=14).commitment
    if finished_before:
        h.close("followed up", "done", c)
        h.now += timedelta(days=1)
    before = h.close("followed up", "done", c).closed[0]
    assert _reflection_counts(h) == [1, 0, 0]
    undo = CommitmentUpdate(
        status=CommitmentStatus.OPEN,
        due_on=before.due_on,
        times_done=before.times_done,
        last_done_on=before.last_done_on,
    )
    back = h.service.update(UID, c.id, undo, TZ)
    assert back.last_done_on == (h.today - timedelta(days=1) if finished_before else None)
    assert _reflection_counts(h) == [0, 0, 0]


def test_the_reflection_counts_a_late_evening_finish_on_the_users_day(h: Harness) -> None:
    c = h.add("x", repeat_every_days=14).commitment
    h.now = MONDAY.replace(hour=23, minute=30)
    assert h.now.astimezone(UTC).date() == h.today + timedelta(days=1)
    h.close("followed up", "done", c)
    assert _reflection_counts(h) == [1, 0, 0]
    h.now += timedelta(hours=1)
    assert _reflection_counts(h) == [0, 0, 0]


def test_a_plain_untimed_todo_has_no_day(h: Harness) -> None:
    created = h.service.create(UID, CommitmentCreate(text="Buy milk"), TZ)
    assert (created.due_on, created.follow_up_questions) == (None, [])
