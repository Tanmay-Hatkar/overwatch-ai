"""
test_day_plan_routes.py — Integration tests for the day planner (ADR-0040):
a plan through POST /chat, and POST /chat/plan/lock.

Full stack via `authed_client` (TestClient -> route -> service -> repository
-> test Postgres). Only the LLM is mocked, at each service's import site.
"""

import json
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.config import settings

CHAT_LLM = "app.services.chat_service.call_llm"
PLAN_LLM = "app.services.day_plan_service.call_llm"


def _tomorrow(hour: int) -> str:
    """An ISO UTC instant tomorrow at `hour`."""
    day = (datetime.now(UTC) + timedelta(days=1)).date().isoformat()
    return f"{day}T{hour:02d}:00:00+00:00"


def _block(text: str, hour: int, **fields: object) -> dict:
    return {"text": text, "start": _tomorrow(hour), "duration_minutes": 60, **fields}


def test_chat_returns_a_plan_and_saves_nothing(authed_client: TestClient) -> None:
    """plan_day answers with blocks; the commitments list stays empty."""
    later = (datetime.now(UTC) + timedelta(minutes=20)).strftime("%H:%M")
    planner_output = json.dumps(
        {
            "blocks": [{"text": "Write", "start": later, "duration_minutes": 30, "kind": "task"}],
            "reply": "One block. Lock it in?",
        }
    )
    with (
        patch(CHAT_LLM, return_value=json.dumps({"intent": "plan_day", "reply": "..."})),
        patch(PLAN_LLM, return_value=planner_output),
    ):
        response = authed_client.post(
            "/chat", json={"message": "plan the rest of today", "timezone": "UTC"}
        )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["intent"] == "plan_day"
    assert body["reply"] == "One block. Lock it in?"
    # Written just before midnight UTC, "later" can fall on tomorrow and be dropped.
    if body["plan"] is not None:
        assert body["plan"][0]["text"] == "Write"
        assert body["plan"][0]["kind"] == "task"
    assert authed_client.get("/commitments").json() == []


def test_chat_accepts_a_pending_plan_and_locks_it_in(authed_client: TestClient) -> None:
    """confirm_plan saves the pending_plan the client sent."""
    with patch(CHAT_LLM, return_value=json.dumps({"intent": "confirm_plan", "reply": "..."})):
        response = authed_client.post(
            "/chat",
            json={"message": "lock it in", "pending_plan": [_block("Write", 9)]},
        )

    assert response.status_code == 200, response.text
    locked = response.json()["locked_in"]
    assert [c["text"] for c in locked["created"]] == ["Write"]
    assert [c["text"] for c in authed_client.get("/commitments").json()] == ["Write"]


def test_lock_endpoint_creates_task_blocks(authed_client: TestClient) -> None:
    """The button's lock-in: tasks saved as timed commitments, breaks not."""
    response = authed_client.post(
        "/chat/plan/lock",
        json={
            "blocks": [
                _block("Write", 9, focus=True, reminder_phrase="You said you'd write at 9"),
                _block("Lunch", 12, kind="break"),
                _block("Standup", 13, kind="fixed"),
            ],
            "timezone": "UTC",
        },
    )

    assert response.status_code == 200, response.text
    body = response.json()
    [write] = body["created"]
    assert (write["text"], write["duration_minutes"], write["focus"]) == ("Write", 60, True)
    assert write["reminder_phrase"] == "You said you'd write at 9"
    assert body["reply"] == (
        "Locked in. 1 block on your schedule, starting with Write tomorrow at 9 AM."
    )
    assert write["kind"] == "focus"
    assert [c["text"] for c in authed_client.get("/commitments").json()] == ["Write"]
    history = authed_client.get("/chat/history").json()
    assert [t["content"] for t in history] == ["Lock it in", body["reply"]]


def test_retried_lock_ins_save_each_block_once(authed_client: TestClient) -> None:
    """The button retried, then "lock it in" by chat: the blocks are saved once."""
    plan = [_block("Write", 9), _block("Gym", 18)]
    first = authed_client.post("/chat/plan/lock", json={"blocks": plan, "timezone": "UTC"})
    retry = authed_client.post("/chat/plan/lock", json={"blocks": plan, "timezone": "UTC"})
    with patch(CHAT_LLM, return_value=json.dumps({"intent": "confirm_plan", "reply": "..."})):
        by_chat = authed_client.post("/chat", json={"message": "lock it in", "pending_plan": plan})

    assert [len(r.json()["created"]) for r in (first, retry)] == [2, 0]
    assert by_chat.json()["locked_in"]["created"] == []
    assert sorted(c["text"] for c in authed_client.get("/commitments").json()) == ["Gym", "Write"]


def test_lock_endpoint_schedules_an_existing_todo(authed_client: TestClient) -> None:
    """A block linked to an unscheduled todo gives it a time; undo is clearing due_at."""
    todo = authed_client.post("/commitments", json={"text": "Renew passport"}).json()
    response = authed_client.post(
        "/chat/plan/lock", json={"blocks": [_block("Renew passport", 11, commitment_id=todo["id"])]}
    )

    assert response.status_code == 200, response.text
    [scheduled] = response.json()["scheduled"]
    assert scheduled["id"] == todo["id"]
    assert scheduled["due_at"] is not None

    undone = authed_client.patch(f"/commitments/{todo['id']}", json={"due_at": None}).json()
    assert (undone["due_at"], undone["duration_minutes"]) == (None, None)


def test_lock_endpoint_validates_the_plan(authed_client: TestClient) -> None:
    assert authed_client.post("/chat/plan/lock", json={"blocks": []}).status_code == 422
    too_many = [_block(f"T{i}", 9) for i in range(settings.day_plan_max_blocks + 1)]
    assert authed_client.post("/chat/plan/lock", json={"blocks": too_many}).status_code == 422
    zero = {"blocks": [{"text": "X", "start": "2030-01-01T09:00:00Z", "duration_minutes": 0}]}
    assert authed_client.post("/chat/plan/lock", json=zero).status_code == 422
    naive = {"blocks": [{"text": "X", "start": "2030-01-01T09:00:00", "duration_minutes": 30}]}
    assert authed_client.post("/chat/plan/lock", json=naive).status_code == 422


def test_lock_endpoint_requires_sign_in(client: TestClient) -> None:
    response = client.post("/chat/plan/lock", json={"blocks": [_block("Write", 9)]})
    assert response.status_code == 401
