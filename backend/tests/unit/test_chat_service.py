"""
test_chat_service.py — Unit tests for ChatService.

The LLM is mocked at the import site in chat_service. Tests cover the
three intent branches (add_commitment / query / general), JSON parsing
robustness, error paths, and that add_commitment actually creates a row.
"""

import json
from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.database import Connection
from app.models.chat import ChatRequest, ChatTurn
from app.models.commitment import CommitmentCreate, CommitmentStatus, CommitmentUpdate, Recurrence
from app.providers.mock_calendar_provider import MockCalendarProvider
from app.services.calendar_service import CalendarService
from app.services.chat_service import ChatError, ChatService
from app.services.commitment_service import CommitmentService
from tests import pg

LLM_PATCH = "app.services.chat_service.call_llm"

UID = uuid4()


@pytest.fixture(autouse=True)
def _uid_user(db_connection: Connection) -> None:
    """UID owns this module's rows; the schema requires that user to exist."""
    pg.insert_user(db_connection, UID)


@pytest.fixture
def chat_service(service: CommitmentService) -> ChatService:
    """ChatService wired to the in-memory CommitmentService + mock calendar."""
    return ChatService(service, CalendarService(MockCalendarProvider()))


def _llm_response(intent: str, **fields) -> str:
    """Helper to build the JSON the LLM is expected to return."""
    payload = {"intent": intent, "text": None, "due_at": None, "reply": "default reply"}
    payload.update(fields)
    return json.dumps(payload)


def _future_date(days: int = 2) -> str:
    """A date guaranteed to be in the future relative to test-run time, as
    YYYY-MM-DD. Used instead of a hardcoded calendar date so these tests
    don't quietly break once "today" catches up to whatever date used to be
    hardcoded here -- which is exactly what ChatService._parse_due_at's
    past-due_at clamp is now designed to catch and rewrite."""
    return (datetime.now(UTC) + timedelta(days=days)).date().isoformat()


# ---------------------------------------------------------------------------
# add_commitment intent
# ---------------------------------------------------------------------------


def test_reminder_lead_minutes_threaded_from_llm(chat_service: ChatService) -> None:
    """A heads-up lead (e.g. a meeting) flows from the LLM onto the commitment."""
    fake = _llm_response(
        "add_commitment",
        text="Client meeting",
        due_at="2026-06-04T14:00:00",
        reminder_lead_minutes=15,
        reply="Got it — heads-up 15 min before.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="client meeting at 2pm"))

    assert result.commitment is not None
    assert result.commitment.reminder_lead_minutes == 15


def test_reminder_lead_defaults_to_zero_for_alarms(chat_service: ChatService) -> None:
    """An alarm-style commitment (no lead given) stays at 0 = fire exactly at time."""
    fake = _llm_response(
        "add_commitment",
        text="Wake up",
        due_at="2026-06-04T06:30:00",
        reply="Alarm set.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="wake me at 6:30"))

    assert result.commitment is not None
    assert result.commitment.reminder_lead_minutes == 0


def test_add_commitment_creates_record_and_returns_it(chat_service: ChatService) -> None:
    """add_commitment intent persists the commitment and includes it in the response."""
    fake = _llm_response(
        "add_commitment",
        text="Call mom",
        due_at=f"{_future_date()}T15:00:00",
        reply="Got it — calling mom Thursday at 3pm.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="call mom tomorrow at 3pm"))

    assert result.intent == "add_commitment"
    assert result.commitment is not None
    assert result.commitment.text == "Call mom"
    assert result.commitment.due_at is not None
    assert result.commitment.due_at.hour == 15
    assert "calling mom" in result.reply.lower()


def test_add_commitment_threads_reminder_phrase(chat_service: ChatService) -> None:
    """add_commitment's reminder_phrase (ADR-0021) is threaded through --
    previously chat.py's schema never asked for it at all, so anything
    created via chat fell back to the robotic templated string at
    reminder time regardless of what the LLM could have said."""
    fake = _llm_response(
        "add_commitment",
        text="Call mom",
        due_at="2026-06-04T15:00:00",
        reminder_phrase="You said you'd call mom at 3pm — calling now?",
        reply="Got it — calling mom Thursday at 3pm.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="call mom tomorrow at 3pm"))

    assert result.commitment.reminder_phrase == "You said you'd call mom at 3pm — calling now?"


def test_add_commitment_with_null_due_at(chat_service: ChatService) -> None:
    """No due_at means a floating commitment — still gets created."""
    fake = _llm_response(
        "add_commitment",
        text="Clean my room",
        due_at=None,
        reply="OK, clean your room — added.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="add a task to clean my room"))

    assert result.commitment is not None
    assert result.commitment.due_at is None


def test_add_commitment_skips_create_when_text_missing(chat_service: ChatService) -> None:
    """LLM classifies as add_commitment but provides no text → don't create, just reply."""
    fake = _llm_response("add_commitment", text=None, reply="Sure — what should I add?")
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="add a task"))

    assert result.intent == "add_commitment"
    assert result.commitment is None  # nothing persisted
    assert result.reply  # but we still get a reply


def test_add_commitment_clamps_a_past_due_at_to_now(chat_service: ChatService) -> None:
    """A same-day relative phrase ("tonight") can resolve to an instant
    that's already passed (e.g. no explicit default rule, or a plain LLM
    slip) -- a freshly created commitment must never already be overdue at
    creation time, so a past due_at is clamped forward to "now" rather than
    accepted as-is."""
    past = (datetime.now(UTC) - timedelta(hours=1)).replace(microsecond=0)
    fake = _llm_response(
        "add_commitment",
        text="Water the plants",
        due_at=past.isoformat().replace("+00:00", ""),
        reply="Got it — watering the plants tonight.",
    )
    before = datetime.now(UTC)
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="water the plants tonight"))
    after = datetime.now(UTC)

    assert result.commitment is not None
    assert result.commitment.due_at is not None
    assert before <= result.commitment.due_at <= after  # clamped to "now", not the past value


def test_multi_add_creates_all_items(chat_service: ChatService, service: CommitmentService) -> None:
    """When the LLM returns `items`, every commitment is created."""
    fake = _llm_response(
        "add_commitment",
        items=[
            {"text": "Renew passport", "due_at": None},
            {"text": "Book dentist", "due_at": None},
            {"text": "Email landlord", "due_at": None},
        ],
        reply="Added 3 things to your list.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="passport, dentist, landlord"))

    # The response carries the first for the UI toast...
    assert result.commitment is not None
    assert result.commitment.text == "Renew passport"
    # ...but all three were actually persisted for this user.
    texts = {c.text for c in service.list(UID)}
    assert {"Renew passport", "Book dentist", "Email landlord"} <= texts


def test_multi_add_items_take_precedence_and_skip_blanks(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """`items` wins over top-level text; blank items are skipped, not fatal."""
    fake = _llm_response(
        "add_commitment",
        text="ignored because items present",
        items=[{"text": "Real task", "due_at": None}, {"text": "  ", "due_at": None}],
        reply="Added it.",
    )
    with patch(LLM_PATCH, return_value=fake):
        chat_service.handle(UID, ChatRequest(message="..."))

    texts = [c.text for c in service.list(UID)]
    assert "Real task" in texts
    assert "ignored because items present" not in texts
    assert "" not in texts and "  " not in texts


def test_add_commitment_drops_invalid_due_at(chat_service: ChatService) -> None:
    """A malformed due_at is silently dropped; commitment is still created."""
    fake = _llm_response(
        "add_commitment",
        text="Test commitment",
        due_at="not a real date",
        reply="Added.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="test"))

    assert result.commitment is not None
    assert result.commitment.due_at is None  # invalid date dropped


# ---------------------------------------------------------------------------
# timezone handling
# ---------------------------------------------------------------------------


def test_naive_due_at_interpreted_in_user_timezone(chat_service: ChatService) -> None:
    """
    A naive due_at like '11:00' with a Toronto timezone is stored as the
    matching UTC instant -- so reminders fire at the right absolute time.

    Uses _future_date() (today + a couple days) rather than a fixed
    calendar date, so the EDT-vs-EST offset below matches whatever DST
    regime "today" is actually in when the suite runs (rather than being
    hardcoded to a date that will eventually land in the wrong one).
    """
    fake = _llm_response(
        "add_commitment",
        text="Vosyn meeting",
        due_at=f"{_future_date()}T11:00:00",
        reply="Got it.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(
            UID, ChatRequest(message="meeting at 11am Monday", timezone="America/Toronto")
        )

    assert result.commitment is not None
    assert result.commitment.due_at is not None
    target_local = datetime.fromisoformat(f"{_future_date()}T11:00:00").replace(
        tzinfo=ZoneInfo("America/Toronto")
    )
    assert result.commitment.due_at.astimezone(UTC).hour == target_local.astimezone(UTC).hour


def test_missing_timezone_falls_back_to_utc(chat_service: ChatService) -> None:
    """No timezone supplied → naive due_at is treated as UTC (no shift)."""
    fake = _llm_response(
        "add_commitment",
        text="Test",
        due_at=f"{_future_date()}T11:00:00",
        reply="Added.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="x"))

    assert result.commitment is not None
    assert result.commitment.due_at is not None
    assert result.commitment.due_at.astimezone(UTC).hour == 11


def test_invalid_timezone_falls_back_gracefully(chat_service: ChatService) -> None:
    """A garbage timezone name doesn't crash — falls back to UTC."""
    fake = _llm_response("general", reply="Hey.")
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="hi", timezone="Not/AReal_Zone"))

    assert result.intent == "general"  # handled without error


# ---------------------------------------------------------------------------
# query intent
# ---------------------------------------------------------------------------


def test_query_intent_does_not_create_anything(chat_service: ChatService) -> None:
    """query intent just returns a reply — no side effects."""
    fake = _llm_response(
        "query",
        reply="You have nothing on your plate today.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="what do I have today?"))

    assert result.intent == "query"
    assert result.commitment is None
    assert "nothing" in result.reply.lower()


def test_clarify_intent_creates_nothing(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """A clarify intent (missing/vague info) asks a question and persists nothing."""
    fake = _llm_response(
        "clarify",
        reply="Sure — what time, and how long should I block?",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="add a team meeting tomorrow"))

    assert result.intent == "clarify"
    assert result.commitment is None
    assert "?" in result.reply  # it's a question
    assert service.list(UID) == []  # nothing junk was created


def test_clarify_passes_through_kind_and_options_for_chip_rendering(
    chat_service: ChatService,
) -> None:
    """clarify_kind + clarify_options let the client render tap-only chips
    instead of a plain text bubble (A3: structured clarify)."""
    fake = _llm_response(
        "clarify",
        reply="Got it — want 'Start Night Routine' to repeat every day?",
        clarify_kind="confirm_recurring",
        clarify_options=["Yes, daily", "No, just once"],
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="add it to my routine"))

    assert result.intent == "clarify"
    assert result.clarify_kind == "confirm_recurring"
    assert result.clarify_options == ["Yes, daily", "No, just once"]


def test_clarify_duration_kind_passes_through_with_options(
    chat_service: ChatService,
) -> None:
    """clarify_kind='duration' (a start time is known, length is not) uses
    the same tap-chip mechanism as confirm_recurring/confirm_target -- no
    dedicated client UI needed, it's driven entirely by clarify_options."""
    fake = _llm_response(
        "clarify",
        reply="Got it, 2pm — how long should I block?",
        clarify_kind="duration",
        clarify_options=["30 min", "1 hour", "1.5 hours", "2 hours"],
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="team meeting at 2pm tomorrow"))

    assert result.intent == "clarify"
    assert result.commitment is None
    assert result.clarify_kind == "duration"
    assert result.clarify_options == ["30 min", "1 hour", "1.5 hours", "2 hours"]


def test_clarify_kind_defaults_to_none_when_llm_omits_it(
    chat_service: ChatService,
) -> None:
    """An older/degraded LLM response with no clarify_kind at all falls back
    to None cleanly — the client's existing free-text bubble still works."""
    fake = _llm_response("clarify", reply="What time works?")
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="sometime next week"))

    assert result.intent == "clarify"
    assert result.clarify_kind is None
    assert result.clarify_options is None


def test_clarify_fields_are_dropped_on_non_clarify_intents(
    chat_service: ChatService,
) -> None:
    """clarify_kind/clarify_options must never leak onto a non-clarify
    response, even if the LLM's JSON happened to include stray values."""
    fake = _llm_response(
        "general",
        reply="Hey.",
        clarify_kind="open",
        clarify_options=["should", "never", "appear"],
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="hi"))

    assert result.intent == "general"
    assert result.clarify_kind is None
    assert result.clarify_options is None


# ---------------------------------------------------------------------------
# modify_commitment intent (natural-language editing of existing commitments)
# ---------------------------------------------------------------------------


def test_modify_commitment_updates_due_at_and_regenerates_reminder_phrase(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """The core case: reschedule via chat, reminder_phrase regenerated in
    the same call so it doesn't go stale relative to the new time."""
    c = service.create(
        UID,
        CommitmentCreate(text="Finish the deck", due_at=datetime(2026, 5, 12, 15, 0, tzinfo=UTC)),
    )
    new_due_str = f"{_future_date()}T17:00:00"
    fake = _llm_response(
        "modify_commitment",
        target_commitment_id=str(c.id),
        due_at=new_due_str,
        reminder_phrase="You said you'd finish the deck by 5pm tomorrow — done?",
        reply="Moved to tomorrow at 5pm.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(
            UID, ChatRequest(message="push the deck to tomorrow at 5pm", timezone="America/Toronto")
        )

    expected_utc_hour = (
        datetime.fromisoformat(new_due_str)
        .replace(tzinfo=ZoneInfo("America/Toronto"))
        .astimezone(UTC)
        .hour
    )
    assert result.intent == "modify_commitment"
    assert result.commitment.id == c.id
    assert result.commitment.due_at.astimezone(UTC).hour == expected_utc_hour
    assert (
        result.commitment.reminder_phrase
        == "You said you'd finish the deck by 5pm tomorrow — done?"
    )
    # Untouched fields stay untouched.
    assert result.commitment.text == "Finish the deck"


def test_modify_commitment_only_touches_fields_the_llm_returned(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """Changing recurrence alone must not clobber text/due_at."""
    due = datetime(2026, 5, 12, 9, 0, tzinfo=UTC)
    c = service.create(
        UID, CommitmentCreate(text="Hit the gym", due_at=due, recurrence=Recurrence.WEEKLY)
    )
    fake = _llm_response(
        "modify_commitment",
        target_commitment_id=str(c.id),
        recurrence="daily",
        reply="Switched to every day.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="make the gym thing every day"))

    assert result.commitment.recurrence == Recurrence.DAILY
    assert result.commitment.text == "Hit the gym"
    assert result.commitment.due_at == due


def test_modify_commitment_unknown_target_id_is_a_noop(chat_service: ChatService) -> None:
    """A hallucinated/stale id shouldn't crash the turn -- just no-op."""
    fake = _llm_response(
        "modify_commitment",
        target_commitment_id=str(uuid4()),
        due_at="2026-05-13T17:00:00",
        reply="Moved it.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="push it to tomorrow"))

    assert result.commitment is None


def test_modify_commitment_missing_target_id_is_a_noop(chat_service: ChatService) -> None:
    """No target_commitment_id at all (LLM forgot to set it) -- no-op, not a crash."""
    fake = _llm_response(
        "modify_commitment",
        target_commitment_id=None,
        due_at="2026-05-13T17:00:00",
        reply="Moved it.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="push it to tomorrow"))

    assert result.commitment is None


def test_modify_commitment_cannot_target_another_users_commitment(
    chat_service: ChatService, service: CommitmentService, db_connection: Connection
) -> None:
    """Scoped by user_id via CommitmentService.get() -- an id belonging to
    a different user is treated as not found, not leaked/edited."""
    other_user = pg.insert_user(db_connection)
    c = service.create(other_user, CommitmentCreate(text="Someone else's task", due_at=None))
    fake = _llm_response(
        "modify_commitment",
        target_commitment_id=str(c.id),
        text="Hijacked",
        reply="Updated.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="rename that"))

    assert result.commitment is None
    assert service.get(other_user, c.id).text == "Someone else's task"


def test_modify_commitment_cannot_target_a_done_commitment(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """A done commitment is a closed chapter -- modify_commitment only
    applies to open ones."""
    c = service.create(UID, CommitmentCreate(text="Finish the deck", due_at=None))
    service.update(UID, c.id, CommitmentUpdate(status=CommitmentStatus.DONE))
    fake = _llm_response(
        "modify_commitment",
        target_commitment_id=str(c.id),
        due_at="2026-05-13T17:00:00",
        reply="Moved it.",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="push it to tomorrow"))

    assert result.commitment is None


def test_query_intent_prompt_includes_current_state(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """The user prompt includes open + overdue commitments for the LLM to reason over."""
    from app.models.commitment import CommitmentCreate

    today_noon = datetime.combine(date.today(), datetime.min.time().replace(hour=12), tzinfo=UTC)
    yesterday = datetime.now(UTC) - timedelta(days=1)
    service.create(UID, CommitmentCreate(text="Lunch with Alex", due_at=today_noon))
    service.create(UID, CommitmentCreate(text="Update docs", due_at=yesterday))

    fake = _llm_response("query", reply="checked.")
    with patch(LLM_PATCH, return_value=fake) as mock:
        chat_service.handle(UID, ChatRequest(message="what's on my plate?"))

    user_prompt = mock.call_args.kwargs["user_prompt"]
    assert "Lunch with Alex" in user_prompt
    assert "Update docs" in user_prompt


def test_query_intent_formats_commitment_time_in_user_timezone(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """due_at is stored UTC; the prompt shown to the LLM must render it in
    the user's local timezone, not raw UTC (regression: _format_commitment_list
    called strftime() directly on the UTC-aware datetime, so a 4pm-local
    commitment showed as '8pm'). Built from 4pm America/New_York converted
    to UTC (via ZoneInfo, so DST is handled correctly) rather than a
    hardcoded UTC offset, so this doesn't flip between EST/EDT."""
    from zoneinfo import ZoneInfo

    from app.models.commitment import CommitmentCreate

    ny = ZoneInfo("America/New_York")
    four_pm_ny_today = datetime.now(ny).replace(hour=16, minute=0, second=0, microsecond=0)
    service.create(
        UID, CommitmentCreate(text="Call the dentist", due_at=four_pm_ny_today.astimezone(UTC))
    )

    fake = _llm_response("query", reply="checked.")
    with patch(LLM_PATCH, return_value=fake) as mock:
        chat_service.handle(
            UID,
            ChatRequest(message="what's on my plate?", timezone="America/New_York"),
        )

    user_prompt = mock.call_args.kwargs["user_prompt"]
    # Scoped to the commitment's own due-time formatting, not a bare
    # substring search — the prompt separately includes the current wall
    # clock time, which can legitimately read "8:00 PM" on any given day
    # this test happens to run, unrelated to the due_at formatting bug.
    assert "Call the dentist (due 4:00 PM)" in user_prompt
    assert "Call the dentist (due 8:00 PM)" not in user_prompt


def test_query_intent_buckets_today_by_user_timezone_not_utc(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """A commitment due late evening US-Eastern can already be tomorrow in
    UTC. Bucketing must use the user's timezone (to_user_date), not a raw
    UTC .date() comparison, or it silently drops out of 'today'/'overdue'
    (regression: _build_user_prompt compared due_at.date() directly against
    the local today_date). Computed off the real current time in
    America/New_York (via ZoneInfo, so DST is handled correctly) rather
    than a hardcoded UTC offset, to avoid the day-boundary flakiness this
    suite has hit before (see git history)."""
    from zoneinfo import ZoneInfo

    from app.models.commitment import CommitmentCreate

    ny = ZoneInfo("America/New_York")
    eleven_pm_ny_today = datetime.now(ny).replace(hour=23, minute=0, second=0, microsecond=0)
    service.create(
        UID, CommitmentCreate(text="Late call", due_at=eleven_pm_ny_today.astimezone(UTC))
    )

    fake = _llm_response("query", reply="checked.")
    with patch(LLM_PATCH, return_value=fake) as mock:
        chat_service.handle(
            UID,
            ChatRequest(message="what's on my plate?", timezone="America/New_York"),
        )

    user_prompt = mock.call_args.kwargs["user_prompt"]
    assert "Late call" in user_prompt


# ---------------------------------------------------------------------------
# general intent
# ---------------------------------------------------------------------------


def test_general_intent_just_replies(chat_service: ChatService) -> None:
    """general intent is small talk — no creation, no DB write."""
    fake = _llm_response("general", reply="Hey. What's on your mind?")
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="hi"))

    assert result.intent == "general"
    assert result.commitment is None
    assert result.reply == "Hey. What's on your mind?"


# ---------------------------------------------------------------------------
# Conversation history
# ---------------------------------------------------------------------------


def test_history_is_injected_into_prompt(chat_service: ChatService) -> None:
    """The recent conversation turns appear in the user prompt as context."""
    history = [
        ChatTurn(role="user", content="I'm planning my week"),
        ChatTurn(role="assistant", content="Tell me what's on it."),
    ]
    fake = _llm_response("general", reply="OK.")
    with patch(LLM_PATCH, return_value=fake) as mock:
        chat_service.handle(
            UID, ChatRequest(message="actually, add a meeting for Tuesday", history=history)
        )

    user_prompt = mock.call_args.kwargs["user_prompt"]
    assert "planning my week" in user_prompt
    assert "what's on it" in user_prompt


# ---------------------------------------------------------------------------
# Robustness — LLM output quirks
# ---------------------------------------------------------------------------


def test_strips_markdown_code_fences(chat_service: ChatService) -> None:
    """LLM wrapping JSON in ```json ... ``` is tolerated."""
    fake = "```json\n" + _llm_response("general", reply="Hi.") + "\n```"
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="hi"))
    assert result.reply == "Hi."


# ---------------------------------------------------------------------------
# Error paths
# ---------------------------------------------------------------------------


def test_raises_when_llm_unavailable(chat_service: ChatService) -> None:
    """call_llm returning None bubbles up as ChatError."""
    with patch(LLM_PATCH, return_value=None):
        with pytest.raises(ChatError, match="unavailable"):
            chat_service.handle(UID, ChatRequest(message="hi"))


def test_raises_on_invalid_json(chat_service: ChatService) -> None:
    """Non-JSON LLM output → ChatError."""
    with patch(LLM_PATCH, return_value="this is plainly not JSON"):
        with pytest.raises(ChatError, match="not valid JSON"):
            chat_service.handle(UID, ChatRequest(message="hi"))


def test_raises_on_missing_required_fields(chat_service: ChatService) -> None:
    """JSON missing 'intent' or 'reply' → ChatError."""
    with patch(LLM_PATCH, return_value='{"foo": "bar"}'):
        with pytest.raises(ChatError):
            chat_service.handle(UID, ChatRequest(message="hi"))


def test_raises_on_invalid_intent_value(chat_service: ChatService) -> None:
    """An intent value outside the allowed set → ChatError (Pydantic validation)."""
    fake = json.dumps({"intent": "delete_my_account", "text": None, "due_at": None, "reply": "no"})
    with patch(LLM_PATCH, return_value=fake):
        with pytest.raises(ChatError):
            chat_service.handle(UID, ChatRequest(message="hi"))


# ---------------------------------------------------------------------------
# stale-check reply interception (ADR-0017)
# ---------------------------------------------------------------------------


def _stale_llm_response(outcome: str, **fields) -> str:
    """Helper to build the JSON the stale-check classifier is expected to return."""
    payload = {"outcome": outcome, "new_due_at": None, "reply": "OK."}
    payload.update(fields)
    return json.dumps(payload)


def test_no_pending_check_leaves_normal_flow_unchanged(chat_service: ChatService) -> None:
    """With no pending stale check-in, handle() behaves exactly as before —
    exactly one (normal) LLM call."""
    fake = _llm_response("general", reply="Hi there.")
    with patch(LLM_PATCH, return_value=fake) as mock:
        result = chat_service.handle(UID, ChatRequest(message="hi"))

    assert result.intent == "general"
    mock.assert_called_once()


def test_pending_check_still_valid_short_circuits_normal_flow(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """A 'still_valid' reply is handled entirely by the stale-check
    classifier — the normal add/query/general LLM call never runs."""
    c = service.create(UID, CommitmentCreate(text="Finish the deck", due_at=None))
    service.mark_stale_check_sent(UID, c.id)

    fake = _stale_llm_response("still_valid", reply="Good to know — still on the list.")
    with patch(LLM_PATCH, return_value=fake) as mock:
        result = chat_service.handle(UID, ChatRequest(message="yeah still doing it"))

    assert result.intent == "general"
    assert result.reply == "Good to know — still on the list."
    mock.assert_called_once()  # one LLM call total (the stale-check classifier)

    # No longer pending — this only ever fires once.
    assert service.list_pending_stale_checks(UID) == []
    # The plan itself is unchanged.
    assert service.get(UID, c.id).status == CommitmentStatus.OPEN


def test_pending_check_abandon_updates_status(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """An 'abandon' reply marks the commitment abandoned — a choice the
    user made, not a deletion, not a failure."""
    c = service.create(UID, CommitmentCreate(text="Call the dentist", due_at=None))
    service.mark_stale_check_sent(UID, c.id)

    fake = _stale_llm_response("abandon", reply="Got it — letting that one go.")
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="nah don't need to anymore"))

    assert result.reply == "Got it — letting that one go."
    assert service.get(UID, c.id).status == CommitmentStatus.ABANDONED
    assert service.list_pending_stale_checks(UID) == []


def test_pending_check_reschedule_updates_due_at(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """A 'reschedule' reply moves due_at to the new time, resolved in the
    user's timezone (same helper the normal add_commitment path uses)."""
    c = service.create(UID, CommitmentCreate(text="Finish the deck", due_at=None))
    service.mark_stale_check_sent(UID, c.id)

    new_due_str = f"{_future_date()}T17:00:00"
    fake = _stale_llm_response(
        "reschedule", new_due_at=new_due_str, reply="Moved to tomorrow at 5pm."
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(
            UID, ChatRequest(message="yeah but tomorrow at 5pm now", timezone="America/Toronto")
        )

    expected_utc_hour = (
        datetime.fromisoformat(new_due_str)
        .replace(tzinfo=ZoneInfo("America/Toronto"))
        .astimezone(UTC)
        .hour
    )
    assert result.reply == "Moved to tomorrow at 5pm."
    updated = service.get(UID, c.id)
    assert updated.due_at is not None
    assert updated.due_at.astimezone(UTC).hour == expected_utc_hour
    assert service.list_pending_stale_checks(UID) == []


def test_pending_check_reschedule_without_new_time_stays_pending(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """If the classifier can't extract a new time, we never guess one —
    due_at is left as-is. Regression coverage: this check-in must stay
    pending (NOT acknowledged) so the user's actual next reply gets a real
    chance to supply a time, instead of the check-in silently closing
    forever with due_at never having moved (stale_check_sent_at is a
    one-way door — acknowledging here would mean this commitment can never
    be asked about again)."""
    c = service.create(UID, CommitmentCreate(text="Finish the deck", due_at=None))
    service.mark_stale_check_sent(UID, c.id)

    fake = _stale_llm_response(
        "reschedule",
        new_due_at=None,
        reply="No problem — want to pick a new time, or should I just call it done for now?",
    )
    with patch(LLM_PATCH, return_value=fake):
        result = chat_service.handle(UID, ChatRequest(message="gonna move it but not sure when"))

    assert service.get(UID, c.id).due_at is None
    assert (
        result.reply
        == "No problem — want to pick a new time, or should I just call it done for now?"
    )
    # Still pending — deferred, not resolved.
    pending_ids = [p.id for p in service.list_pending_stale_checks(UID)]
    assert c.id in pending_ids


def test_pending_check_reschedule_resolves_on_a_later_reply_with_a_time(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """Follow-up to the above: once the reschedule-without-a-time case
    left the check-in pending, the user's NEXT message gets intercepted
    again — and if that one has a concrete time, it resolves normally
    (due_at moves, check-in finally acknowledged)."""
    c = service.create(UID, CommitmentCreate(text="Finish the deck", due_at=None))
    service.mark_stale_check_sent(UID, c.id)

    first = _stale_llm_response(
        "reschedule", new_due_at=None, reply="Want to pick a new time, or call it done?"
    )
    with patch(LLM_PATCH, return_value=first):
        chat_service.handle(UID, ChatRequest(message="gonna move it but not sure when"))
    assert service.list_pending_stale_checks(UID) != []  # still pending after first reply

    new_due_str = f"{_future_date()}T17:00:00"
    second = _stale_llm_response(
        "reschedule", new_due_at=new_due_str, reply="Moved to tomorrow at 5pm."
    )
    with patch(LLM_PATCH, return_value=second):
        result = chat_service.handle(
            UID, ChatRequest(message="let's say tomorrow at 5pm", timezone="America/Toronto")
        )

    expected_utc_hour = (
        datetime.fromisoformat(new_due_str)
        .replace(tzinfo=ZoneInfo("America/Toronto"))
        .astimezone(UTC)
        .hour
    )
    assert result.reply == "Moved to tomorrow at 5pm."
    updated = service.get(UID, c.id)
    assert updated.due_at is not None
    assert updated.due_at.astimezone(UTC).hour == expected_utc_hour
    assert service.list_pending_stale_checks(UID) == []


def test_pending_check_unrelated_falls_through_to_normal_flow(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """An 'unrelated' reply acknowledges the check-in but still runs the
    normal chat pipeline for the SAME message (two LLM calls total)."""
    c = service.create(UID, CommitmentCreate(text="Finish the deck", due_at=None))
    service.mark_stale_check_sent(UID, c.id)

    stale_fake = _stale_llm_response("unrelated", reply="")
    normal_fake = _llm_response("general", reply="Sure, tell me more.")

    with patch(LLM_PATCH, side_effect=[stale_fake, normal_fake]) as mock:
        result = chat_service.handle(UID, ChatRequest(message="also remind me to call mom later"))

    assert mock.call_count == 2
    assert result.intent == "general"
    assert result.reply == "Sure, tell me more."
    # The check-in is no longer pending even though the reply was unrelated —
    # we don't keep re-intercepting future messages waiting for an answer.
    assert service.list_pending_stale_checks(UID) == []
    assert service.get(UID, c.id).status == CommitmentStatus.OPEN


def test_multiple_pending_checks_all_acknowledged_by_one_reply(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """When several check-ins are pending at once, a single reply resolves
    all of them in one dedicated LLM call."""
    a = service.create(UID, CommitmentCreate(text="Finish the deck", due_at=None))
    b = service.create(UID, CommitmentCreate(text="Call the plumber", due_at=None))
    service.mark_stale_check_sent(UID, a.id)
    service.mark_stale_check_sent(UID, b.id)

    fake = _stale_llm_response("still_valid", reply="Both still on — good to know.")
    with patch(LLM_PATCH, return_value=fake) as mock:
        result = chat_service.handle(UID, ChatRequest(message="yeah both still happening"))

    assert result.reply == "Both still on — good to know."
    mock.assert_called_once()
    assert service.list_pending_stale_checks(UID) == []


def test_pending_check_llm_unavailable_leaves_it_pending_and_falls_through(
    chat_service: ChatService, service: CommitmentService
) -> None:
    """If the stale-check classifier call itself fails (LLM unavailable),
    we don't lose the pending state — it falls through to the normal
    pipeline for this message and stays pending for a future reply."""
    c = service.create(UID, CommitmentCreate(text="Finish the deck", due_at=None))
    service.mark_stale_check_sent(UID, c.id)

    normal_fake = _llm_response("general", reply="Hey.")
    with patch(LLM_PATCH, side_effect=[None, normal_fake]) as mock:
        result = chat_service.handle(UID, ChatRequest(message="hi"))

    assert mock.call_count == 2
    assert result.reply == "Hey."
    # Still pending — we'll try to interpret the next message as a reply too.
    assert len(service.list_pending_stale_checks(UID)) == 1
