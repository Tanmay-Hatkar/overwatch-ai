"""
test_focus_routes.py — Integration tests for the /focus endpoints (ADR-0029).

Full stack through TestClient -> route -> FocusService -> repositories ->
test Postgres DB. Rule edge cases live in test_focus_rules.py; these check
wiring, status codes, auth, and the outcome-only event contract.
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

TZ = "?timezone=America/Toronto"


def _add_target(client: TestClient, kind: str, value: str) -> dict:
    response = client.post("/focus/targets", json={"kind": kind, "value": value})
    assert response.status_code == 201, response.text
    return response.json()


def _guarded_block_now(client: TestClient, focus: bool = True) -> dict:
    start = datetime.now(UTC) - timedelta(minutes=10)
    response = client.post(
        "/commitments",
        json={
            "text": "Write the report",
            "due_at": start.isoformat(),
            "duration_minutes": 60,
            "focus": focus,
            "reminder_phrase": "You said you'd write the report now",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


# ---------------------------------------------------------------------------
# Targets
# ---------------------------------------------------------------------------


def test_target_crud(authed_client: TestClient) -> None:
    site = _add_target(authed_client, "web_domain", "WWW.YouTube.com")
    app = _add_target(authed_client, "android_package", "com.instagram.android")
    assert site["value"] == "youtube.com"

    listed = authed_client.get("/focus/targets").json()
    assert {t["id"] for t in listed} == {site["id"], app["id"]}

    assert authed_client.delete(f"/focus/targets/{site['id']}").status_code == 204
    assert authed_client.delete(f"/focus/targets/{site['id']}").status_code == 404
    assert [t["id"] for t in authed_client.get("/focus/targets").json()] == [app["id"]]


def test_duplicate_target_is_409(authed_client: TestClient) -> None:
    _add_target(authed_client, "web_domain", "reddit.com")
    response = authed_client.post(
        "/focus/targets", json={"kind": "web_domain", "value": "reddit.com"}
    )
    assert response.status_code == 409


@pytest.mark.parametrize(
    "body",
    [
        {"kind": "web_domain", "value": "https://youtube.com/watch?v=x"},
        {"kind": "web_domain", "value": ""},
        {"kind": "android_package", "value": "instagram"},
        {"kind": "ios_bundle", "value": "com.burbn.instagram"},
        {"kind": "web_domain", "value": "youtube.com", "history": ["youtube.com/watch"]},
    ],
)
def test_invalid_target_is_422(authed_client: TestClient, body: dict) -> None:
    assert authed_client.post("/focus/targets", json=body).status_code == 422


def test_delete_unknown_target_is_404(authed_client: TestClient) -> None:
    assert authed_client.delete(f"/focus/targets/{uuid4()}").status_code == 404


# ---------------------------------------------------------------------------
# Today
# ---------------------------------------------------------------------------


def test_today_payload(authed_client: TestClient) -> None:
    guarded = _guarded_block_now(authed_client)
    _guarded_block_now(authed_client, focus=False)
    _add_target(authed_client, "web_domain", "youtube.com")

    response = authed_client.get(f"/focus/today{TZ}")
    assert response.status_code == 200
    body = response.json()
    assert body["timezone"] == "America/Toronto"
    assert set(body) == {"day", "timezone", "generated_at", "blocks", "targets"}
    [block] = body["blocks"]
    assert block["id"] == guarded["id"]
    assert block["reminder_phrase"] == "You said you'd write the report now"
    start = datetime.fromisoformat(block["start"])
    end = datetime.fromisoformat(block["end"])
    assert end - start == timedelta(minutes=60)
    assert [t["value"] for t in body["targets"]] == ["youtube.com"]


def test_today_unknown_timezone_falls_back_to_utc(authed_client: TestClient) -> None:
    body = authed_client.get("/focus/today?timezone=Not/AZone").json()
    assert body["timezone"] == "UTC"


# ---------------------------------------------------------------------------
# Events
# ---------------------------------------------------------------------------


def test_record_event(authed_client: TestClient) -> None:
    block = _guarded_block_now(authed_client)
    occurred = datetime.now(UTC).isoformat()
    response = authed_client.post(
        "/focus/events",
        json={"block_id": block["id"], "outcome": "went_back", "occurred_at": occurred},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["block_id"] == block["id"]
    assert body["outcome"] == "went_back"
    assert set(body) == {"id", "block_id", "outcome", "occurred_at", "created_at"}


@pytest.mark.parametrize("extra", ["url", "app", "package", "domain", "usage", "history"])
def test_event_refuses_anything_but_the_outcome(authed_client: TestClient, extra: str) -> None:
    block = _guarded_block_now(authed_client)
    response = authed_client.post(
        "/focus/events",
        json={
            "block_id": block["id"],
            "outcome": "dismissed",
            "occurred_at": datetime.now(UTC).isoformat(),
            extra: "https://youtube.com/watch?v=x",
        },
    )
    assert response.status_code == 422


def test_event_rejects_unknown_outcome(authed_client: TestClient) -> None:
    block = _guarded_block_now(authed_client)
    response = authed_client.post(
        "/focus/events",
        json={
            "block_id": block["id"],
            "outcome": "binged",
            "occurred_at": datetime.now(UTC).isoformat(),
        },
    )
    assert response.status_code == 422


def test_event_for_unknown_block_is_404(authed_client: TestClient) -> None:
    response = authed_client.post(
        "/focus/events",
        json={
            "block_id": str(uuid4()),
            "outcome": "moved",
            "occurred_at": datetime.now(UTC).isoformat(),
        },
    )
    assert response.status_code == 404


def test_event_in_the_future_is_422(authed_client: TestClient) -> None:
    block = _guarded_block_now(authed_client)
    future = (datetime.now(UTC) + timedelta(hours=2)).isoformat()
    response = authed_client.post(
        "/focus/events", json={"block_id": block["id"], "outcome": "moved", "occurred_at": future}
    )
    assert response.status_code == 422


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/focus/today"),
        ("get", "/focus/targets"),
        ("post", "/focus/targets"),
        ("delete", f"/focus/targets/{uuid4()}"),
        ("post", "/focus/events"),
    ],
)
def test_focus_routes_require_auth(client: TestClient, method: str, path: str) -> None:
    assert getattr(client, method)(path).status_code == 401
