"""
test_calendar_routes.py — Integration tests for /calendar endpoints.

The /calendar display routes require authentication and build a per-user
provider. A signed-in user with no stored Google token falls back to the
MockCalendarProvider in the (default) development environment, so these
tests still see mock events.
"""

from datetime import datetime
from urllib.parse import parse_qs, urlparse

import pytest
import requests
from fastapi.testclient import TestClient

from app.config import settings
from app.repositories.user_repository import UserRepository
from app.services.jwt_service import issue_session_token


@pytest.fixture
def authed_client(client: TestClient, db_connection) -> TestClient:
    """A TestClient carrying a valid bearer token for a freshly-created user."""
    repo = UserRepository(db_connection)
    user = repo.create("g-cal", "cal@example.com", "Cal User", None)
    client.headers["Authorization"] = f"Bearer {issue_session_token(user.id)}"
    return client


def test_today_requires_auth(client: TestClient) -> None:
    """GET /calendar/today is 401 without a session."""
    assert client.get("/calendar/today").status_code == 401


def test_today_returns_list(authed_client: TestClient) -> None:
    """GET /calendar/today returns a JSON array (possibly empty)."""
    response = authed_client.get("/calendar/today")
    assert response.status_code == 200
    assert isinstance(response.json(), list)


def test_today_event_shape(authed_client: TestClient) -> None:
    """If today has events, each item has the expected fields."""
    response = authed_client.get("/calendar/today")
    events = response.json()
    # We may or may not have events depending on day of week — only assert
    # shape if there are any
    for e in events:
        assert "id" in e
        assert "source" in e
        assert "title" in e
        assert "start_at" in e
        assert "end_at" in e
        assert "all_day" in e


def test_connection_status_false_when_not_connected(authed_client: TestClient) -> None:
    """A user who hasn't linked Google reports connected=False."""
    response = authed_client.get("/calendar/connection")
    assert response.status_code == 200
    assert response.json() == {"connected": False}


def test_connection_status_requires_auth(client: TestClient) -> None:
    """GET /calendar/connection is 401 without a session."""
    assert client.get("/calendar/connection").status_code == 401


def test_disconnect_is_idempotent(authed_client: TestClient) -> None:
    """POST /calendar/disconnect returns 204 even with nothing stored."""
    assert authed_client.post("/calendar/disconnect").status_code == 204


def test_today_accepts_a_timezone(authed_client: TestClient) -> None:
    """GET /calendar/today?timezone= resolves "today" on the device's clock."""
    response = authed_client.get("/calendar/today", params={"timezone": "America/New_York"})
    assert response.status_code == 200
    starts = [datetime.fromisoformat(e["start_at"]) for e in response.json()]
    assert starts == sorted(starts)


def test_today_with_unknown_timezone_falls_back_to_utc(authed_client: TestClient) -> None:
    """An unrecognised timezone name isn't an error — the server uses UTC."""
    response = authed_client.get("/calendar/today", params={"timezone": "Not/AZone"})
    assert response.status_code == 200


def test_week_route_is_gone(authed_client: TestClient) -> None:
    """The dead /calendar/week route was cut (ADR-0031)."""
    assert authed_client.get("/calendar/week").status_code == 404


# ---------------------------------------------------------------------------
# Connect from the mobile app (ADR-0031)
# ---------------------------------------------------------------------------

CLIENT_ID = "test-client-id.apps.googleusercontent.com"
CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly"
# RFC 7636 Appendix B worked example: this verifier's S256 challenge.
VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"


@pytest.fixture
def google_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    """Pretend the server has Google OAuth client credentials."""
    monkeypatch.setattr(settings, "google_client_id", CLIENT_ID)
    monkeypatch.setattr(settings, "google_client_secret", "test-client-secret")
    monkeypatch.setattr(settings, "backend_url", "https://api.example.test")


class _FakeResponse:
    """Just enough of requests.Response for the OAuth glue."""

    def __init__(self, status_code: int, body: dict | None = None) -> None:
        self.status_code = status_code
        self.ok = 200 <= status_code < 300
        self._body = body or {}
        self.text = str(self._body)

    def json(self) -> dict:
        return self._body


@pytest.fixture
def google_token_endpoint(monkeypatch: pytest.MonkeyPatch) -> list[dict]:
    """
    Stub Google's token + revoke endpoints. Returns the list of calls so a
    test can inspect them; set `google_token_endpoint_reply` via the
    `token_reply` helper below to change what the token endpoint answers.
    """
    calls: list[dict] = []
    reply = {
        "status": 200,
        "body": {
            "access_token": "ya29.access",
            "refresh_token": "1//refresh",
            "expires_in": 3599,
            "scope": CALENDAR_SCOPE,
            "token_type": "Bearer",
        },
    }

    def fake_post(url: str, data: dict, timeout: int) -> _FakeResponse:
        calls.append({"url": url, "data": data})
        if url.endswith("/revoke"):
            return _FakeResponse(200)
        return _FakeResponse(reply["status"], reply["body"])

    monkeypatch.setattr("app.services.google_calendar_oauth.requests.post", fake_post)
    calls.append({"reply": reply})  # calls[0] is the mutable reply config
    return calls


def _start(client: TestClient) -> dict[str, list[str]]:
    """Run /start and return the consent URL's parsed query."""
    response = client.post("/calendar/connect/google/start", json={"code_challenge": CHALLENGE})
    assert response.status_code == 200
    url = response.json()["auth_url"]
    assert url.startswith("https://accounts.google.com/o/oauth2/v2/auth?")
    return parse_qs(urlparse(url).query)


def _callback(client: TestClient, **params: str) -> str:
    """Hit the callback (no bearer: it's Google's redirect); return the Location."""
    response = client.get(
        "/calendar/connect/google/callback",
        params=params,
        headers={"Authorization": ""},
        follow_redirects=False,
    )
    assert response.status_code == 302
    return response.headers["location"]


def _complete(client: TestClient, state: str, code: str = "auth-code", verifier: str = VERIFIER):
    """Finish the connect from the app; return the response."""
    return client.post(
        "/calendar/connect/google/complete",
        json={"code": code, "state": state, "code_verifier": verifier},
    )


def _connect(client: TestClient) -> None:
    """Run the whole connect flow for the client's user."""
    state = _start(client)["state"][0]
    deep_link = parse_qs(urlparse(_callback(client, code="auth-code", state=state)).query)
    assert _complete(client, deep_link["state"][0], deep_link["code"][0]).status_code == 204


def _stored_tokens(db_connection) -> int:
    return db_connection.execute("SELECT COUNT(*) AS n FROM google_calendar_tokens").fetchone()["n"]


def test_start_requires_auth(client: TestClient, google_configured: None) -> None:
    """Only a signed-in user can start linking a calendar."""
    response = client.post("/calendar/connect/google/start", json={"code_challenge": CHALLENGE})
    assert response.status_code == 401


def test_start_is_503_when_google_not_configured(
    authed_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Without client credentials the server says so instead of a broken URL."""
    monkeypatch.setattr(settings, "google_client_id", "")
    response = authed_client.post(
        "/calendar/connect/google/start", json={"code_challenge": CHALLENGE}
    )
    assert response.status_code == 503


@pytest.mark.parametrize(
    "body", [{}, {"code_challenge": "too-short"}, {"code_challenge": CHALLENGE + "="}]
)
def test_start_requires_an_s256_challenge(
    authed_client: TestClient, google_configured: None, body: dict
) -> None:
    """Without a well-formed PKCE challenge there is no consent URL."""
    assert authed_client.post("/calendar/connect/google/start", json=body).status_code == 422


def test_start_returns_read_only_offline_pkce_consent_url(
    authed_client: TestClient, google_configured: None
) -> None:
    """The consent URL asks for calendar.readonly, offline, with PKCE, to our callback."""
    query = _start(authed_client)
    assert query["client_id"] == [CLIENT_ID]
    assert query["scope"] == [CALENDAR_SCOPE]
    assert query["access_type"] == ["offline"]
    assert query["prompt"] == ["consent"]
    assert query["redirect_uri"] == ["https://api.example.test/calendar/connect/google/callback"]
    assert query["login_hint"] == ["cal@example.com"]
    assert query["code_challenge"] == [CHALLENGE]
    assert query["code_challenge_method"] == ["S256"]
    assert query["state"][0]


def test_callback_hands_code_and_state_to_the_app_without_exchanging(
    authed_client: TestClient, db_connection, google_configured: None, google_token_endpoint
) -> None:
    """The browser redirect only deep-links back; it never redeems the code."""
    state = _start(authed_client)["state"][0]
    location = _callback(authed_client, code="4/0 auth+code", state=state)
    assert location.startswith("hyperfocus://calendar?")
    assert parse_qs(urlparse(location).query) == {"code": ["4/0 auth+code"], "state": [state]}
    assert len(google_token_endpoint) == 1  # only the reply config — no exchange
    assert _stored_tokens(db_connection) == 0


def test_complete_exchanges_with_the_verifier_and_stores_the_token(
    authed_client: TestClient, db_connection, google_configured: None, google_token_endpoint
) -> None:
    """The app's verifier goes to Google with the code; the token is stored."""
    _connect(authed_client)

    exchange = google_token_endpoint[1]
    assert exchange["data"]["code"] == "auth-code"
    assert exchange["data"]["code_verifier"] == VERIFIER
    assert exchange["data"]["redirect_uri"].endswith("/calendar/connect/google/callback")

    row = db_connection.execute("SELECT * FROM google_calendar_tokens").fetchone()
    assert row["access_token"] == "ya29.access"
    assert row["refresh_token"] == "1//refresh"
    assert row["scopes"] == CALENDAR_SCOPE
    assert row["expiry"] is not None


def test_connection_reports_true_after_connecting(
    authed_client: TestClient, google_configured: None, google_token_endpoint
) -> None:
    """GET /calendar/connection flips to connected once the app completes."""
    _connect(authed_client)
    assert authed_client.get("/calendar/connection").json() == {"connected": True}


def test_complete_requires_auth(client: TestClient, google_configured: None) -> None:
    """Finishing a connect needs the app's session."""
    assert _complete(client, "any-state").status_code == 401


def test_complete_rejects_a_state_issued_to_another_user(
    authed_client: TestClient, db_connection, google_configured: None, google_token_endpoint
) -> None:
    """
    A forwarded consent link can't bind a calendar across accounts: the state
    names the sender, so another user finishing with it is refused before
    any code is redeemed.
    """
    sender_state = _start(authed_client)["state"][0]
    other = UserRepository(db_connection).create("g-other", "other@example.com", "Other", None)
    authed_client.headers["Authorization"] = f"Bearer {issue_session_token(other.id)}"

    response = _complete(authed_client, sender_state)
    assert response.status_code == 400
    assert response.json()["detail"] == "state_invalid"
    assert len(google_token_endpoint) == 1
    assert _stored_tokens(db_connection) == 0


@pytest.mark.parametrize("verifier", ["short", "x" * 129, "has space" * 6])
def test_complete_requires_a_well_formed_verifier(
    authed_client: TestClient, google_configured: None, google_token_endpoint, verifier: str
) -> None:
    """RFC 7636 verifiers are 43–128 unreserved characters."""
    state = _start(authed_client)["state"][0]
    assert _complete(authed_client, state, verifier=verifier).status_code == 422


def test_complete_rejects_a_tampered_state(
    authed_client: TestClient, db_connection, google_configured: None, google_token_endpoint
) -> None:
    """A state not signed by us never reaches Google's token endpoint."""
    state = _start(authed_client)["state"][0]
    response = _complete(authed_client, state[:-4] + "AAAA")
    assert response.status_code == 400
    assert response.json()["detail"] == "state_invalid"
    assert len(google_token_endpoint) == 1
    assert _stored_tokens(db_connection) == 0


def test_complete_rejects_an_expired_state(
    authed_client: TestClient,
    google_configured: None,
    google_token_endpoint,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A state older than its TTL is refused."""
    monkeypatch.setattr(settings, "calendar_connect_state_ttl_minutes", -1)
    state = _start(authed_client)["state"][0]
    assert _complete(authed_client, state).json()["detail"] == "state_invalid"


def test_complete_rejects_a_session_token_as_state(
    authed_client: TestClient, google_configured: None, google_token_endpoint
) -> None:
    """A bearer session token is not a connect state (different audience)."""
    session_token = authed_client.headers["Authorization"].removeprefix("Bearer ")
    assert _complete(authed_client, session_token).json()["detail"] == "state_invalid"


def test_state_is_not_accepted_as_a_session_token(
    authed_client: TestClient, google_configured: None
) -> None:
    """The state rides in a URL; it must never work as a bearer token."""
    state = _start(authed_client)["state"][0]
    authed_client.headers["Authorization"] = f"Bearer {state}"
    assert authed_client.get("/auth/me").status_code == 401


def test_callback_reports_denied_consent(client: TestClient) -> None:
    """The user tapping Cancel on Google's screen deep-links a 'denied'."""
    location = _callback(client, error="access_denied", state="whatever")
    assert location == "hyperfocus://calendar?calendar_error=denied"


def test_callback_reports_missing_code_or_state(client: TestClient) -> None:
    """A callback without code + state is refused."""
    location = _callback(client, code="auth-code")
    assert location == "hyperfocus://calendar?calendar_error=missing_code_or_state"


def test_complete_reports_a_failed_exchange(
    authed_client: TestClient, db_connection, google_configured: None, google_token_endpoint
) -> None:
    """Google rejecting the code (or the verifier) is 'exchange_failed'; nothing stored."""
    google_token_endpoint[0]["reply"].update(status=400, body={"error": "invalid_grant"})
    state = _start(authed_client)["state"][0]
    response = _complete(authed_client, state, code="bad-code")
    assert response.status_code == 400
    assert response.json()["detail"] == "exchange_failed"
    assert _stored_tokens(db_connection) == 0


def test_complete_reports_unticked_calendar_permission(
    authed_client: TestClient, db_connection, google_configured: None, google_token_endpoint
) -> None:
    """Consent without the calendar scope (granular consent) isn't stored."""
    google_token_endpoint[0]["reply"]["body"]["scope"] = "openid"
    state = _start(authed_client)["state"][0]
    assert _complete(authed_client, state).json()["detail"] == "scope_denied"
    assert _stored_tokens(db_connection) == 0


def test_disconnect_revokes_and_removes_the_token(
    authed_client: TestClient, db_connection, google_configured: None, google_token_endpoint
) -> None:
    """Disconnect revokes the refresh token at Google and deletes the row."""
    _connect(authed_client)

    assert authed_client.post("/calendar/disconnect").status_code == 204
    revoke = google_token_endpoint[-1]
    assert revoke["url"].endswith("/revoke")
    assert revoke["data"] == {"token": "1//refresh"}
    assert authed_client.get("/calendar/connection").json() == {"connected": False}


def test_disconnect_still_removes_token_when_revoke_fails(
    authed_client: TestClient,
    db_connection,
    google_configured: None,
    google_token_endpoint,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Google being unreachable doesn't stop the user disconnecting."""
    _connect(authed_client)

    def broken_post(*_args, **_kwargs):
        raise requests.ConnectionError("offline")

    monkeypatch.setattr("app.services.google_calendar_oauth.requests.post", broken_post)
    assert authed_client.post("/calendar/disconnect").status_code == 204
    assert authed_client.get("/calendar/connection").json() == {"connected": False}


def test_disconnect_requires_auth(client: TestClient) -> None:
    """POST /calendar/disconnect is 401 without a session."""
    assert client.post("/calendar/disconnect").status_code == 401
