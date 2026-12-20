"""
calendar_connection_service.py — Link, unlink, and read a user's Google
Calendar (ADR-0011, ADR-0031).

Owns the business rules around the google_calendar_tokens row:
  - start():      mint a signed state and the Google consent URL carrying
                  the app's PKCE challenge
  - complete():   for the signed-in user, check the state names them,
                  exchange the code with the app's PKCE verifier, and store
                  the read-only token
  - disconnect(): revoke the token at Google (best-effort) and delete it
  - calendar_for(): build a CalendarService for one user's events

Routes translate outcomes to HTTP / deep links; they never touch the
repositories directly.
"""

import logging
from uuid import UUID

import psycopg

from app.config import settings
from app.models.user import UserResponse
from app.providers.calendar_provider import CalendarProvider
from app.providers.empty_calendar_provider import EmptyCalendarProvider
from app.providers.google_calendar_provider import GoogleCalendarProvider
from app.providers.mock_calendar_provider import MockCalendarProvider
from app.repositories.google_calendar_tokens_repository import (
    GoogleCalendarTokensRepository,
)
from app.services import google_calendar_oauth
from app.services.calendar_service import CalendarService

logger = logging.getLogger(__name__)


class CalendarConnectError(Exception):
    """
    A connect that can't be completed.

    `code` is the short, stable reason returned to the app.
    """

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class CalendarConnectionService:
    """Business logic for a user's Google Calendar connection."""

    def __init__(self, tokens: GoogleCalendarTokensRepository) -> None:
        """
        Args:
            tokens: Data access for stored calendar credentials.
        """
        self._tokens = tokens

    def is_connected(self, user_id: UUID) -> bool:
        """
        Args:
            user_id: The user to check.

        Returns:
            True if the user has a stored calendar token.
        """
        return self._tokens.get(user_id) is not None

    def start(self, user: UserResponse, code_challenge: str) -> str:
        """
        Begin connecting: return the Google consent URL for this user.

        Args:
            user: The signed-in user.
            code_challenge: PKCE S256 challenge of the verifier the app keeps.

        Returns:
            An accounts.google.com URL carrying a signed state for `user`
            and the PKCE challenge.

        Raises:
            CalendarOAuthError: If Google OAuth isn't configured on this server.
        """
        state = google_calendar_oauth.issue_state(user.id)
        return google_calendar_oauth.build_authorization_url(
            state, code_challenge, login_hint=user.email
        )

    def complete(self, user_id: UUID, code: str, state: str, code_verifier: str) -> None:
        """
        Finish connecting for the signed-in user: check the state names them,
        exchange the code with the PKCE verifier, and store the token.

        Args:
            user_id: The signed-in user finishing the connect.
            code: Authorization code from Google.
            state: The signed state from start(), as Google returned it.
            code_verifier: The PKCE verifier whose challenge went to start().

        Raises:
            CalendarConnectError: With code 'state_invalid', 'scope_denied',
                'exchange_failed', or 'store_failed'.
        """
        self._check_state(state, user_id)
        try:
            creds = google_calendar_oauth.exchange_code(code, code_verifier)
        except google_calendar_oauth.CalendarScopeDeniedError as exc:
            raise CalendarConnectError("scope_denied", str(exc)) from exc
        except google_calendar_oauth.CalendarOAuthError as exc:
            logger.warning("calendar: code exchange failed: %s", exc)
            raise CalendarConnectError("exchange_failed", str(exc)) from exc
        try:
            self._tokens.upsert(user_id, **creds)
        except psycopg.Error as exc:
            logger.exception("calendar: failed to store token for user %s", user_id)
            raise CalendarConnectError("store_failed", "Could not save the calendar token") from exc
        logger.info("Calendar connected for user %s", user_id)

    def disconnect(self, user_id: UUID) -> bool:
        """
        Unlink the calendar: revoke at Google (best-effort) and delete the row.

        Args:
            user_id: The user disconnecting.

        Returns:
            True if a stored token was removed, False if none was stored.
        """
        row = self._tokens.get(user_id)
        if row is None:
            return False
        token = row.get("refresh_token") or row.get("access_token")
        if token:
            google_calendar_oauth.revoke_token(token)
        removed = self._tokens.delete(user_id)
        logger.info("Calendar disconnected for user %s", user_id)
        return removed

    def calendar_for(self, user_id: UUID) -> CalendarService:
        """
        Build a CalendarService reading this user's events.

        A connected user reads Google (refreshed tokens are persisted back).
        Otherwise production shows nothing and development shows mock events.

        Args:
            user_id: The user whose calendar to read.

        Returns:
            A CalendarService over the right provider.
        """
        row = self._tokens.get(user_id)
        if row is not None:
            provider: CalendarProvider = GoogleCalendarProvider.from_token_row(
                row, on_refresh=lambda creds: self._persist_refresh(user_id, creds)
            )
            return CalendarService(provider)
        if settings.environment == "production":
            return CalendarService(EmptyCalendarProvider())
        return CalendarService(MockCalendarProvider())

    def _check_state(self, state: str, user_id: UUID) -> None:
        """Verify the state and that it was issued to the user finishing."""
        try:
            state_user = google_calendar_oauth.verify_state(state)
        except google_calendar_oauth.CalendarOAuthError as exc:
            logger.warning("calendar: rejected connect state: %s", exc)
            raise CalendarConnectError("state_invalid", str(exc)) from exc
        if state_user != user_id:
            logger.warning("calendar: connect state belongs to another user")
            raise CalendarConnectError("state_invalid", "State was issued to another user")

    def _persist_refresh(self, user_id: UUID, creds) -> None:
        """Write a refreshed access token back (best-effort)."""
        try:
            self._tokens.upsert(
                user_id,
                access_token=creds.token,
                refresh_token=creds.refresh_token,
                token_uri=creds.token_uri,
                client_id=creds.client_id,
                client_secret=creds.client_secret,
                scopes=" ".join(creds.scopes or []),
                expiry=creds.expiry.isoformat() if creds.expiry else None,
            )
        except Exception:  # noqa: BLE001 — refresh persistence is best-effort
            logger.warning("calendar: failed to persist refreshed token", exc_info=True)
