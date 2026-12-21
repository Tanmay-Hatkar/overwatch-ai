"""
test_must_do_routes.py — The starred must-do (ADR-0044) through the API.

The phone escalates nudges only for the one must-do, so the API keeps at most
one open must-do per user: starring a task unstars the others.
"""

from fastapi.testclient import TestClient


def _create(client: TestClient, text: str, **fields: object) -> dict:
    response = client.post("/commitments", json={"text": text, **fields})
    assert response.status_code == 201
    return response.json()


def _must_dos(client: TestClient) -> list[str]:
    return [c["text"] for c in client.get("/commitments").json() if c["must_do"]]


def test_a_new_commitment_is_not_a_must_do(authed_client: TestClient) -> None:
    """must_do defaults to false and is always in the response."""
    assert _create(authed_client, "Plain")["must_do"] is False


def test_starring_a_task_makes_it_the_only_must_do(authed_client: TestClient) -> None:
    """PATCH must_do=true stars this task and unstars the previous one."""
    first = _create(authed_client, "Edit the video", must_do=True)
    second = _create(authed_client, "Write the report")
    assert _must_dos(authed_client) == ["Edit the video"]

    response = authed_client.patch(f"/commitments/{second['id']}", json={"must_do": True})

    assert response.status_code == 200
    assert response.json()["must_do"] is True
    assert _must_dos(authed_client) == ["Write the report"]
    assert authed_client.get(f"/commitments/{first['id']}").json()["must_do"] is False


def test_creating_a_must_do_unstars_the_previous_one(authed_client: TestClient) -> None:
    """POST with must_do=true moves the star too."""
    _create(authed_client, "Old must-do", must_do=True)
    _create(authed_client, "New must-do", must_do=True)
    assert _must_dos(authed_client) == ["New must-do"]


def test_unstarring_leaves_no_must_do(authed_client: TestClient) -> None:
    """PATCH must_do=false removes the star without touching other fields."""
    task = _create(
        authed_client, "Edit the video", must_do=True, due_at="2026-12-21T15:00:00+00:00"
    )

    response = authed_client.patch(f"/commitments/{task['id']}", json={"must_do": False})

    assert response.json()["must_do"] is False
    assert response.json()["due_at"].startswith("2026-12-21T15:00:00")
    assert _must_dos(authed_client) == []


def test_a_must_do_routine_keeps_its_star_when_done_for_today(authed_client: TestClient) -> None:
    """Completing a recurring must-do rolls it forward and keeps it starred."""
    task = _create(
        authed_client,
        "Practice guitar",
        must_do=True,
        recurrence="daily",
        due_at="2026-12-20T18:00:00+00:00",
    )

    body = authed_client.patch(f"/commitments/{task['id']}", json={"status": "done"}).json()

    assert body["status"] == "open"
    assert body["must_do"] is True


def test_starring_an_unknown_task_keeps_the_current_must_do(authed_client: TestClient) -> None:
    """PATCH must_do=true on a missing id is a 404 that leaves the star where it was."""
    _create(authed_client, "Edit the video", must_do=True)

    response = authed_client.patch(
        "/commitments/00000000-0000-0000-0000-000000000000", json={"must_do": True}
    )

    assert response.status_code == 404
    assert _must_dos(authed_client) == ["Edit the video"]
