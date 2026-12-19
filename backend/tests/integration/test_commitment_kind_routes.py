"""
test_commitment_kind_routes.py — Commitment kinds over HTTP (ADR-0041):
POST and PATCH /commitments accept a kind and return it, with its defaults.
"""

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

LATER = datetime.now(UTC).replace(microsecond=0) + timedelta(days=2)


def test_kind_through_the_api(authed_client: TestClient) -> None:
    """POST and PATCH /commitments accept a kind and return it."""
    created = authed_client.post(
        "/commitments",
        json={"text": "Dentist", "due_at": LATER.isoformat(), "kind": "event"},
    ).json()
    assert (created["kind"], created["duration_minutes"]) == ("event", 60)
    patched = authed_client.patch(f"/commitments/{created['id']}", json={"kind": "meeting"})
    assert patched.json()["kind"] == "meeting"
    assert authed_client.post("/commitments", json={"text": "x", "kind": "nope"}).status_code == 422
