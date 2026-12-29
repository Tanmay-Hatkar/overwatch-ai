"""
test_upcoming_moves.py — The requests Upcoming sends to move a task and undo
the move (ADR-0051, mobile/src/lib/moveDay.js) put it back exactly as it was.
"""

import pytest
from fastapi.testclient import TestClient

TZ = "America/Toronto"
MOVE_TO_TIME = {"due_at": "2026-12-31T14:00:00Z"}


@pytest.mark.parametrize(
    ("fields", "move", "undo"),
    [
        pytest.param(
            {"kind": "follow_up", "due_on": "2026-12-22", "repeat_every_days": 4},
            {"due_on": "2026-12-31"},
            [{"due_on": "2026-12-22"}],
            id="day-task",
        ),
        pytest.param(
            {
                "due_at": "2026-12-22T14:00:00Z",
                "duration_minutes": 30,
                "focus": True,
                "reminder_phrase": "Still on?",
            },
            MOVE_TO_TIME,
            [{"due_at": "2026-12-22T14:00:00Z", "reminder_phrase": "Still on?"}],
            id="timed",
        ),
        pytest.param({"must_do": True}, MOVE_TO_TIME, [{"due_at": None}], id="no-day"),
        pytest.param(
            {"kind": "todo", "duration_minutes": 30, "reminder_phrase": "Fix it?"},
            MOVE_TO_TIME,
            [{"due_at": None, "reminder_phrase": "Fix it?"}, {"duration_minutes": 30}],
            id="no-day-with-length",
        ),
    ],
)
def test_undoing_a_move_restores_the_task(
    authed_client: TestClient, fields: dict, move: dict, undo: list[dict]
) -> None:
    created = authed_client.post(
        f"/commitments?timezone={TZ}", json={"text": "Send the invoice", **fields}
    ).json()
    url = f"/commitments/{created['id']}?timezone={TZ}"

    moved = authed_client.patch(url, json=move).json()
    assert (moved["due_on"], moved["due_at"]) == (move.get("due_on"), move.get("due_at"))
    assert moved["follow_up_questions"] == []

    for step in undo:
        response = authed_client.patch(url, json=step)
        assert response.status_code == 200, response.text
    back = response.json()
    assert {**back, "updated_at": None} == {**created, "updated_at": None}
