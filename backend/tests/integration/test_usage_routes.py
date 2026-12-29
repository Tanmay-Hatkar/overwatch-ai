"""
test_usage_routes.py — Integration tests for the /usage endpoints (ADR-0036).

Full stack through TestClient -> route -> UsageService -> repositories ->
test Postgres DB. Checks wiring, auth, the report token, and that no caller
can read another account's events.
"""

from collections.abc import Generator
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.database import Connection, get_db
from app.main import app
from app.models.user import UserResponse
from app.repositories.user_repository import UserRepository
from app.services.jwt_service import issue_session_token

REPORT_TOKEN = "report-token-for-tests-0123456789abcdef"


def _today() -> str:
    return datetime.now(UTC).date().isoformat()


def _event(event_id: str, type_: str = "screen_viewed", **props: object) -> dict:
    return {
        "id": event_id,
        "type": type_,
        "occurred_at": datetime.now(UTC).isoformat(),
        "properties": props,
    }


@pytest.fixture(autouse=True)
def owner_is_test_user(monkeypatch: pytest.MonkeyPatch) -> None:
    """Only the owner (USAGE_REPORT_EMAIL) is logged; make that test_user."""
    monkeypatch.setattr(settings, "usage_report_email", "test@example.com")


@pytest.fixture
def other_client(db_connection: Connection) -> Generator[TestClient, None, None]:
    """A second signed-in account, sharing the test database."""
    other = UserRepository(db_connection).create(
        google_id="g-other", email="other@example.com", name="Other", picture=None
    )

    def _override_get_db() -> Generator[Connection, None, None]:
        yield db_connection

    app.dependency_overrides[get_db] = _override_get_db
    client = TestClient(app)
    client.headers["Authorization"] = f"Bearer {issue_session_token(other.id)}"
    yield client
    app.dependency_overrides.clear()


@pytest.fixture
def report_token(monkeypatch: pytest.MonkeyPatch, test_user: UserResponse) -> str:
    """Configure the report token to read test_user's log."""
    monkeypatch.setattr(settings, "usage_report_token", REPORT_TOKEN)
    monkeypatch.setattr(settings, "usage_report_email", "TEST@example.com")
    return REPORT_TOKEN


def test_settings_and_upload(authed_client: TestClient) -> None:
    assert authed_client.get("/usage/settings").json() == {"enabled": True}
    body = {"events": [_event("evt-00001", screen="Today"), _event("evt-00002", "made_up")]}
    response = authed_client.post("/usage/events", json=body)
    assert response.status_code == 200, response.text
    assert response.json() == {"accepted": 1, "duplicates": 0, "rejected": 1, "enabled": True}


def test_upload_requires_session(client: TestClient) -> None:
    assert client.post("/usage/events", json={"events": []}).status_code == 401
    assert client.get("/usage/settings").status_code == 401
    assert client.get(f"/usage/summary?day={_today()}").status_code == 401


def test_batch_cap(authed_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    too_many = {
        "events": [_event(f"evt-{i:05d}") for i in range(settings.usage_ingest_max_batch + 1)]
    }
    assert authed_client.post("/usage/events", json=too_many).status_code == 422


def test_switched_off(authed_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "usage_log_enabled", False)
    assert authed_client.get("/usage/settings").json() == {"enabled": False}
    result = authed_client.post("/usage/events", json={"events": [_event("evt-00003")]}).json()
    assert result == {"accepted": 0, "duplicates": 0, "rejected": 0, "enabled": False}


def test_summary_and_events_for_own_account(authed_client: TestClient) -> None:
    authed_client.post(
        "/usage/events",
        json={
            "events": [
                _event("evt-00004", screen="Today"),
                _event("evt-00005", "nudge_shown", block_id="b1", package="com.x.y"),
                _event("evt-00006", "api_error", method="GET", endpoint="/goals", status=500),
                _event("evt-00009", "nudge_blocked", block_id="b1", package="com.x.y"),
            ]
        },
    )
    summary = authed_client.get(f"/usage/summary?day={_today()}&timezone=UTC").json()
    assert summary["total_events"] == 4
    assert summary["app"]["screen_views"] == {"Today": 1}
    assert summary["nudges"]["shown"] == 1
    assert summary["errors"]["total"] == 1
    events = authed_client.get(f"/usage/events?start={_today()}&timezone=UTC").json()
    assert [e["id"] for e in events["events"]] == [
        "evt-00004",
        "evt-00005",
        "evt-00006",
        "evt-00009",
    ]


def test_other_accounts_are_not_logged(authed_client: TestClient, other_client: TestClient) -> None:
    assert other_client.get("/usage/settings").json() == {"enabled": False}
    refused = other_client.post("/usage/events", json={"events": [_event("evt-00008")]}).json()
    assert refused == {"accepted": 0, "duplicates": 0, "rejected": 0, "enabled": False}
    assert authed_client.get("/usage/settings").json() == {"enabled": True}
    authed_client.post("/usage/events", json={"events": [_event("evt-00007")]})
    mine = authed_client.get(f"/usage/events?start={_today()}&timezone=UTC").json()
    theirs = other_client.get(f"/usage/events?start={_today()}&timezone=UTC").json()
    assert [e["id"] for e in mine["events"]] == ["evt-00007"]
    assert theirs["events"] == []
    # No parameter selects an account: a stray user_id is ignored.
    sneaky = other_client.get(f"/usage/summary?day={_today()}&user_id=anything").json()
    assert (sneaky["total_events"], sneaky["enabled"]) == (0, False)


def test_unset_owner_email_logs_nobody(
    authed_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "usage_report_email", "")
    assert authed_client.get("/usage/settings").json() == {"enabled": False}
    result = authed_client.post("/usage/events", json={"events": [_event("evt-00012")]}).json()
    assert result["accepted"] == 0 and result["enabled"] is False


def test_report_token_reads_only_the_owner(
    authed_client: TestClient, other_client: TestClient, client: TestClient, report_token: str
) -> None:
    authed_client.post("/usage/events", json={"events": [_event("evt-00009")]})
    other_client.post("/usage/events", json={"events": [_event("evt-00010"), _event("evt-00011")]})
    headers = {"Authorization": f"Bearer {report_token}"}
    summary = client.get(f"/usage/summary?day={_today()}&timezone=UTC", headers=headers)
    assert summary.status_code == 200, summary.text
    assert summary.json()["total_events"] == 1
    events = client.get(f"/usage/events?start={_today()}", headers=headers).json()
    assert [e["id"] for e in events["events"]] == ["evt-00009"]


def test_report_token_cannot_write_or_act_as_a_session(
    client: TestClient, report_token: str
) -> None:
    headers = {"Authorization": f"Bearer {report_token}"}
    assert client.post("/usage/events", json={"events": []}, headers=headers).status_code == 401
    assert client.get("/commitments", headers=headers).status_code == 401
    assert client.get("/auth/me", headers=headers).status_code == 401


def test_report_token_rules(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    url = f"/usage/summary?day={_today()}"
    # Unset token: the string is just an invalid session.
    monkeypatch.setattr(settings, "usage_report_token", "")
    assert client.get(url, headers={"Authorization": f"Bearer {REPORT_TOKEN}"}).status_code == 401
    # Set, but no owner email / owner never signed in.
    monkeypatch.setattr(settings, "usage_report_token", REPORT_TOKEN)
    monkeypatch.setattr(settings, "usage_report_email", "")
    assert client.get(url, headers={"Authorization": f"Bearer {REPORT_TOKEN}"}).status_code == 401
    monkeypatch.setattr(settings, "usage_report_email", "nobody@example.com")
    assert client.get(url, headers={"Authorization": f"Bearer {REPORT_TOKEN}"}).status_code == 401
    # Wrong token.
    assert client.get(url, headers={"Authorization": "Bearer nope"}).status_code == 401


def test_bad_range_is_422(authed_client: TestClient) -> None:
    response = authed_client.get("/usage/events?start=2026-12-16&end=2026-12-01")
    assert response.status_code == 422
