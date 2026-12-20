"""
test_timed_block_routes.py — Integration tests for timed blocks (ADR-0027):
duration_minutes + focus through /commitments, /commitments/parse and /chat.

Full stack via the `authed_client` fixture (TestClient -> route -> service
-> repository -> test Postgres DB). The LLM is mocked at each service's import
site; nothing else is.
"""

import json
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient

CHAT_LLM = "app.services.chat_service.call_llm"
PARSER_LLM = "app.services.commitment_parser_service.call_llm"


def _future_local(hour: int, days: int = 2) -> str:
    """A naive local ISO datetime safely in the future."""
    day = (datetime.now(UTC) + timedelta(days=days)).date().isoformat()
    return f"{day}T{hour:02d}:00:00"


def _create_block(client: TestClient, **fields: object) -> dict:
    """POST a commitment with a start time plus the given fields."""
    body = {"text": "Interview prep", "due_at": f"{_future_local(14)}+00:00", **fields}
    response = client.post("/commitments", json=body)
    assert response.status_code == 201, response.text
    return response.json()


# ---------------------------------------------------------------------------
# /commitments
# ---------------------------------------------------------------------------


def test_post_defaults_to_no_duration_and_unguarded(authed_client: TestClient) -> None:
    """Clients that don't know about blocks get the old shape plus defaults."""
    response = authed_client.post("/commitments", json={"text": "Call mom"})

    assert response.status_code == 201
    body = response.json()
    assert body["duration_minutes"] is None
    assert body["focus"] is False


def test_post_creates_a_guarded_timed_block(authed_client: TestClient) -> None:
    """duration_minutes + focus round-trip through POST and GET."""
    created = _create_block(authed_client, duration_minutes=90, focus=True)

    fetched = authed_client.get(f"/commitments/{created['id']}").json()
    assert fetched["duration_minutes"] == 90
    assert fetched["focus"] is True


def test_list_includes_block_fields(authed_client: TestClient) -> None:
    """GET /commitments exposes the block fields on every row."""
    _create_block(authed_client, duration_minutes=45)

    rows = authed_client.get("/commitments").json()
    assert rows[0]["duration_minutes"] == 45
    assert rows[0]["focus"] is False


def test_post_rejects_out_of_range_duration(authed_client: TestClient) -> None:
    """A zero, negative, or over-a-day length is a validation error."""
    for bad in (0, -15, 1441):
        response = authed_client.post("/commitments", json={"text": "X", "duration_minutes": bad})
        assert response.status_code == 422, bad


def test_patch_changes_duration_and_focus(authed_client: TestClient) -> None:
    """PATCH can lengthen a block and guard it."""
    created = _create_block(authed_client, duration_minutes=60)

    response = authed_client.patch(
        f"/commitments/{created['id']}", json={"duration_minutes": 120, "focus": True}
    )

    assert response.status_code == 200
    assert response.json()["duration_minutes"] == 120
    assert response.json()["focus"] is True


def test_patch_omitting_duration_leaves_it(authed_client: TestClient) -> None:
    """A PATCH that doesn't mention the block fields keeps them."""
    created = _create_block(authed_client, duration_minutes=60, focus=True)

    body = authed_client.patch(f"/commitments/{created['id']}", json={"text": "Prep"}).json()

    assert body["duration_minutes"] == 60
    assert body["focus"] is True


def test_patch_with_null_duration_clears_it(authed_client: TestClient) -> None:
    """An explicit null removes the length (the edit form's duration toggle off)."""
    created = _create_block(authed_client, duration_minutes=60)

    body = authed_client.patch(
        f"/commitments/{created['id']}", json={"duration_minutes": None}
    ).json()

    assert body["duration_minutes"] is None


def test_patch_can_unguard_a_block(authed_client: TestClient) -> None:
    """focus=false turns the guard off."""
    created = _create_block(authed_client, focus=True)

    body = authed_client.patch(f"/commitments/{created['id']}", json={"focus": False}).json()

    assert body["focus"] is False


def test_patch_with_null_due_at_clears_the_whole_block(authed_client: TestClient) -> None:
    """Turning the due date off removes the start, and with it the length and guard."""
    created = _create_block(authed_client, duration_minutes=90, focus=True)

    response = authed_client.patch(
        f"/commitments/{created['id']}",
        json={"text": "Interview prep", "due_at": None, "duration_minutes": None, "focus": False},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["due_at"], body["duration_minutes"], body["focus"]) == (None, None, False)

    fetched = {c["id"]: c for c in authed_client.get("/commitments").json()}[created["id"]]
    assert (fetched["due_at"], fetched["duration_minutes"], fetched["focus"]) == (None, None, False)


def test_patch_null_due_at_alone_still_drops_length_and_guard(authed_client: TestClient) -> None:
    """A block needs a start: clearing only due_at can't leave a length or guard behind."""
    created = _create_block(authed_client, duration_minutes=60, focus=True)

    body = authed_client.patch(f"/commitments/{created['id']}", json={"due_at": None}).json()

    assert (body["due_at"], body["duration_minutes"], body["focus"]) == (None, None, False)


def test_patch_clearing_duration_on_missing_commitment_is_404(
    authed_client: TestClient,
) -> None:
    """Clearing a length on a commitment that doesn't exist is a 404."""
    response = authed_client.patch(
        "/commitments/00000000-0000-0000-0000-000000000000", json={"duration_minutes": None}
    )
    assert response.status_code == 404


def test_parse_captures_duration_and_focus(authed_client: TestClient) -> None:
    """POST /commitments/parse stores the LLM's length + guard as fields."""
    fake = json.dumps(
        {
            "text": "Interview prep",
            "due_at": _future_local(14),
            "duration_minutes": 90,
            "focus": True,
        }
    )
    with patch(PARSER_LLM, return_value=fake):
        response = authed_client.post(
            "/commitments/parse", json={"message": "prep at 2:30 for 90 minutes, no distractions"}
        )

    assert response.status_code == 201
    body = response.json()
    assert body["text"] == "Interview prep"
    assert body["duration_minutes"] == 90
    assert body["focus"] is True


# ---------------------------------------------------------------------------
# /chat
# ---------------------------------------------------------------------------


def test_chat_add_creates_a_timed_block(authed_client: TestClient) -> None:
    """A chat add with a stated length returns and stores a structured block."""
    fake = json.dumps(
        {
            "intent": "add_commitment",
            "text": "Team meeting",
            "due_at": _future_local(14),
            "duration_minutes": 60,
            "focus": False,
            "reply": "Got it — team meeting at 2pm for an hour.",
        }
    )
    with patch(CHAT_LLM, return_value=fake):
        response = authed_client.post("/chat", json={"message": "1 hour"})

    assert response.status_code == 200
    commitment = response.json()["commitment"]
    assert commitment["text"] == "Team meeting"
    assert commitment["duration_minutes"] == 60
    stored = authed_client.get(f"/commitments/{commitment['id']}").json()
    assert stored["duration_minutes"] == 60


def test_chat_modify_guards_and_resizes_a_block(authed_client: TestClient) -> None:
    """A chat edit can change the length and turn on the guard."""
    created = _create_block(authed_client, duration_minutes=90)
    fake = json.dumps(
        {
            "intent": "modify_commitment",
            "target_commitment_id": created["id"],
            "duration_minutes": 120,
            "focus": True,
            "reply": "Prep now runs two hours, guarded.",
        }
    )
    with patch(CHAT_LLM, return_value=fake):
        response = authed_client.post("/chat", json={"message": "make prep 2 hours and guard it"})

    assert response.status_code == 200
    stored = authed_client.get(f"/commitments/{created['id']}").json()
    assert stored["duration_minutes"] == 120
    assert stored["focus"] is True
    assert stored["text"] == "Interview prep"
