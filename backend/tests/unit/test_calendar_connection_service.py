"""
test_calendar_connection_service.py — Unit tests for CalendarConnectionService
(ADR-0030): provider selection, refreshed-token persistence, and storage
failures during connect.
"""

import sqlite3
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.config import settings
from app.models.user import UserResponse
from app.providers.empty_calendar_provider import EmptyCalendarProvider
from app.providers.google_calendar_provider import GoogleCalendarProvider
from app.providers.mock_calendar_provider import MockCalendarProvider
from app.repositories.google_calendar_tokens_repository import (
    GoogleCalendarTokensRepository,
)
from app.repositories.user_repository import UserRepository
from app.services import google_calendar_oauth
from app.services.calendar_connection_service import (
    CalendarConnectError,
    CalendarConnectionService,
)

TOKEN_ROW = {
    "access_token": "ya29.access",
    "refresh_token": "1//refresh",
    "token_uri": "https://oauth2.googleapis.com/token",
    "client_id": "cid",
    "client_secret": "secret",
    "scopes": google_calendar_oauth.CALENDAR_SCOPE,
    "expiry": None,
}


@pytest.fixture
def tokens(db_connection: sqlite3.Connection) -> GoogleCalendarTokensRepository:
    """Token repository on the test database."""
    return GoogleCalendarTokensRepository(db_connection)


@pytest.fixture
def connection(
    db_connection: sqlite3.Connection, tokens: GoogleCalendarTokensRepository
) -> CalendarConnectionService:
    """The service under test, wired to the test database."""
    return CalendarConnectionService(tokens, UserRepository(db_connection))


def _provider(service: CalendarConnectionService, user_id) -> object:
    """The provider a built CalendarService wraps."""
    return service.calendar_for(user_id)._provider


def test_calendar_for_connected_user_reads_google(
    connection: CalendarConnectionService, tokens, test_user: UserResponse
) -> None:
    """A stored token means real Google events."""
    tokens.upsert(test_user.id, **TOKEN_ROW)
    assert isinstance(_provider(connection, test_user.id), GoogleCalendarProvider)


def test_calendar_for_unconnected_user_in_development_is_mock(
    connection: CalendarConnectionService, test_user: UserResponse
) -> None:
    """Development shows visible test data when nothing is connected."""
    assert isinstance(_provider(connection, test_user.id), MockCalendarProvider)


def test_calendar_for_unconnected_user_in_production_is_empty(
    connection: CalendarConnectionService, test_user: UserResponse,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Production never invents events."""
    monkeypatch.setattr(settings, "environment", "production")
    assert isinstance(_provider(connection, test_user.id), EmptyCalendarProvider)


def test_refreshed_token_is_persisted(
    connection: CalendarConnectionService, tokens, test_user: UserResponse
) -> None:
    """The provider's on_refresh callback writes the new access token back."""
    tokens.upsert(test_user.id, **TOKEN_ROW)
    provider = _provider(connection, test_user.id)
    refreshed = SimpleNamespace(
        token="ya29.new",
        refresh_token="1//refresh",
        token_uri=TOKEN_ROW["token_uri"],
        client_id="cid",
        client_secret="secret",
        scopes=[google_calendar_oauth.CALENDAR_SCOPE],
        expiry=datetime(2026, 12, 1, 12, 0),
    )
    provider._on_refresh(refreshed)
    assert tokens.get(test_user.id)["access_token"] == "ya29.new"


def test_refresh_persistence_failure_is_swallowed(
    test_user: UserResponse,
) -> None:
    """A DB hiccup while saving a refreshed token never breaks reading events."""
    tokens = MagicMock(spec=GoogleCalendarTokensRepository)
    tokens.get.return_value = TOKEN_ROW
    tokens.upsert.side_effect = sqlite3.OperationalError("locked")
    service = CalendarConnectionService(tokens, MagicMock(spec=UserRepository))
    provider = service.calendar_for(test_user.id)._provider
    provider._on_refresh(SimpleNamespace(
        token="t", refresh_token=None, token_uri="u", client_id="c",
        client_secret="s", scopes=None, expiry=None,
    ))  # no exception


def test_complete_reports_store_failure(
    test_user: UserResponse, monkeypatch: pytest.MonkeyPatch
) -> None:
    """If the token can't be saved the app hears 'store_failed', not a 500."""
    monkeypatch.setattr(google_calendar_oauth, "verify_state", lambda _s: test_user.id)
    monkeypatch.setattr(google_calendar_oauth, "exchange_code", lambda _c: dict(TOKEN_ROW))
    tokens = MagicMock(spec=GoogleCalendarTokensRepository)
    tokens.upsert.side_effect = sqlite3.OperationalError("disk full")
    users = MagicMock(spec=UserRepository)
    users.get_by_id.return_value = test_user
    service = CalendarConnectionService(tokens, users)

    with pytest.raises(CalendarConnectError) as excinfo:
        service.complete("code", "state")
    assert excinfo.value.code == "store_failed"


def test_disconnect_without_a_token_does_nothing(
    connection: CalendarConnectionService, test_user: UserResponse,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Nothing stored → nothing revoked, returns False."""
    revoke = MagicMock()
    monkeypatch.setattr(google_calendar_oauth, "revoke_token", revoke)
    assert connection.disconnect(test_user.id) is False
    revoke.assert_not_called()
