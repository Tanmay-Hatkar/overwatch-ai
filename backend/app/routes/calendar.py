"""
calendar.py — FastAPI routes for the user's Google Calendar.

Display (per signed-in user):
  GET  /calendar/today        Events on the user's local today (?timezone=).
  GET  /calendar/connection   {connected: bool} — has the user linked Google?

Connect from the mobile app (ADR-0030):
  POST /calendar/connect/google/start     Bearer-authenticated. Returns
                                          {auth_url} — Google's consent URL
                                          carrying a signed state naming the user.
  GET  /calendar/connect/google/callback  Google's redirect target. No bearer
                                          (it's a browser redirect): the signed
                                          state identifies the user. Stores the
                                          token and deep-links to
                                          overwatch://calendar?calendar=connected
                                          (or ?calendar_error=<code>).
  POST /calendar/disconnect               Revoke + remove the stored token.

Display endpoints return empty arrays (not 503) if the provider is
unavailable — calendar context is supplementary, not critical.

briefings.py still imports get_calendar_service() (the default singleton)
for its calendar context; that path is not user-scoped yet (see ADR-0011).
"""

import logging
import sqlite3
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import RedirectResponse

from app.config import settings
from app.database import get_db
from app.models.event import CalendarConnectStart, CalendarEvent
from app.models.user import UserResponse
from app.providers.calendar_provider import CalendarProvider
from app.providers.empty_calendar_provider import EmptyCalendarProvider
from app.providers.mock_calendar_provider import MockCalendarProvider
from app.repositories.google_calendar_tokens_repository import (
    GoogleCalendarTokensRepository,
)
from app.repositories.user_repository import UserRepository
from app.routes.auth import current_user
from app.services import google_calendar_oauth
from app.services.calendar_connection_service import (
    CalendarConnectError,
    CalendarConnectionService,
)
from app.services.calendar_service import CalendarService
from app.services.timezone_utils import resolve_timezone

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/calendar", tags=["calendar"])

# Deep link the connect callback finishes on (mobile/app.json `scheme`).
_NATIVE_CALENDAR_REDIRECT = "overwatch://calendar"

# ---------------------------------------------------------------------------
# Default (non-user-scoped) provider singleton — used by briefings.py.
#
# This preserves the pre-existing get_calendar_service() dependency that
# briefings rely on. It never returns a real user's events; per-user events
# come through the display routes below.
# ---------------------------------------------------------------------------


def _select_default_provider() -> CalendarProvider:
    """Pick the default provider for non-user-scoped callers (briefings)."""
    if settings.environment == "production":
        return EmptyCalendarProvider()
    return MockCalendarProvider()


_default_service = CalendarService(_select_default_provider())


def get_calendar_service() -> CalendarService:
    """FastAPI dependency returning the default (non-user) CalendarService."""
    return _default_service


def get_connection_service(
    conn: sqlite3.Connection = Depends(get_db),
) -> CalendarConnectionService:
    """FastAPI dependency wiring a CalendarConnectionService to the request's DB."""
    return CalendarConnectionService(
        GoogleCalendarTokensRepository(conn), UserRepository(conn)
    )


# ---------------------------------------------------------------------------
# Display endpoints
# ---------------------------------------------------------------------------


@router.get("/today", response_model=list[CalendarEvent])
def get_today_events(
    timezone: str | None = None,
    user: UserResponse = Depends(current_user),
    service: CalendarConnectionService = Depends(get_connection_service),
) -> list[CalendarEvent]:
    """
    Return the signed-in user's events for their local today.

    Args:
        timezone: IANA timezone name of the device (defaults to UTC).

    Returns:
        Events overlapping local midnight-to-midnight, sorted by start.
    """
    tz = resolve_timezone(timezone)
    today = datetime.now(tz).date()
    return service.calendar_for(user.id).list_local_day(today, tz)


@router.get("/connection")
def get_connection_status(
    user: UserResponse = Depends(current_user),
    service: CalendarConnectionService = Depends(get_connection_service),
) -> dict[str, bool]:
    """Report whether the signed-in user has connected their Google Calendar."""
    return {"connected": service.is_connected(user.id)}


# ---------------------------------------------------------------------------
# Connect / disconnect
# ---------------------------------------------------------------------------


@router.post("/connect/google/start", response_model=CalendarConnectStart)
def start_google_connect(
    user: UserResponse = Depends(current_user),
    service: CalendarConnectionService = Depends(get_connection_service),
) -> CalendarConnectStart:
    """
    Begin linking Google Calendar: return the consent URL for the app to open.

    Returns:
        {auth_url} — open it in the system browser.

    Raises:
        503 if Google OAuth isn't configured on this server.
    """
    if not google_calendar_oauth.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google Calendar connect is not configured on this server.",
        )
    try:
        return CalendarConnectStart(auth_url=service.start(user))
    except google_calendar_oauth.CalendarOAuthError as exc:
        logger.exception("calendar: could not start connect")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google Calendar connect is not configured on this server.",
        ) from exc


@router.get("/connect/google/callback")
def google_connect_callback(
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    service: CalendarConnectionService = Depends(get_connection_service),
) -> RedirectResponse:
    """
    Receive Google's redirect, store the token, and deep-link back to the app.

    Args:
        code: Authorization code from Google.
        state: The signed state from /start, naming the user.
        error: Present when the user declined or Google reported an error.

    Returns:
        302 to overwatch://calendar?calendar=connected, or
        ?calendar_error=<denied|missing_code_or_state|state_invalid|
        scope_denied|exchange_failed|store_failed>.
    """
    if error:
        logger.info("Calendar OAuth callback returned error: %s", error)
        return _finish_connect(error="denied")
    if not code or not state:
        return _finish_connect(error="missing_code_or_state")
    try:
        service.complete(code, state)
    except CalendarConnectError as exc:
        return _finish_connect(error=exc.code)
    return _finish_connect()


@router.post("/disconnect", status_code=status.HTTP_204_NO_CONTENT)
def disconnect_google(
    user: UserResponse = Depends(current_user),
    service: CalendarConnectionService = Depends(get_connection_service),
) -> None:
    """Revoke and remove the user's stored Google Calendar token. Idempotent."""
    service.disconnect(user.id)


def _finish_connect(error: str | None = None) -> RedirectResponse:
    """
    Deep-link the connect outcome back into the mobile app.

    Args:
        error: A short failure code, or None on success.

    Returns:
        302 redirect to the app's custom URL scheme.
    """
    query = f"calendar_error={error}" if error else "calendar=connected"
    return RedirectResponse(
        url=f"{_NATIVE_CALENDAR_REDIRECT}?{query}", status_code=status.HTTP_302_FOUND
    )
