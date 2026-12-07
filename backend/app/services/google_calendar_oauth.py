"""
google_calendar_oauth.py — Google OAuth glue for connecting a user's
calendar (read-only) from the mobile app (ADR-0031).

Distinct from google_oauth_service (which handles *login* — openid/email/
profile, no stored tokens). This module requests the calendar.readonly
scope with offline access so Google returns a refresh token, and returns
the full credential set for persistence in google_calendar_tokens.

The flow is bound to the device that started it with PKCE (RFC 7636,
S256): the app keeps the code_verifier and sends only its code_challenge,
which goes into the consent URL. Google's redirect to the callback only
hands the code back to the app; the app then finishes with a
bearer-authenticated request carrying the verifier, and the token exchange
needs that verifier. The OAuth `state` is a short-lived JWT naming the user
who started, signed with the session secret under its own audience so it
can never be replayed as a session token (and vice versa); finishing
requires the bearer user to be that same user.

Security: the returned access/refresh tokens are sensitive. Callers store
them in the database (never the repo) and only ever transmit them to
Google's endpoints.
"""

import logging
import secrets
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode
from uuid import UUID

import jwt
import requests

from app.config import settings

logger = logging.getLogger(__name__)


class CalendarOAuthError(Exception):
    """Raised when a calendar OAuth step fails."""


class CalendarScopeDeniedError(CalendarOAuthError):
    """The user completed consent but left calendar access unticked."""


# Read-only calendar access — we never write to the user's calendar.
CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly"

_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
_TOKEN_URL = "https://oauth2.googleapis.com/token"
_REVOKE_URL = "https://oauth2.googleapis.com/revoke"

# Callback path — the same one ADR-0011 registered with Google, so an
# existing OAuth client config keeps working.
CALLBACK_PATH = "/calendar/connect/google/callback"

# The state JWT's audience. A session token has no `aud`, and PyJWT rejects
# a token carrying an `aud` when the verifier doesn't ask for one, so the
# two token kinds can't be swapped.
_STATE_AUDIENCE = "overwatch:calendar-connect"
_ALGORITHM = "HS256"


def is_configured() -> bool:
    """
    Report whether calendar connect can run on this server.

    Returns:
        True when Google OAuth client credentials and the session secret
        (which signs the state) are all set.
    """
    return bool(
        settings.google_client_id and settings.google_client_secret and settings.session_secret
    )


def redirect_uri() -> str:
    """
    Build the calendar-connect redirect URI from settings.backend_url.

    Returns:
        The absolute callback URL registered with Google.
    """
    return f"{settings.backend_url.rstrip('/')}{CALLBACK_PATH}"


def issue_state(user_id: UUID) -> str:
    """
    Sign an OAuth state naming the user who started the connect.

    Args:
        user_id: The signed-in user linking their calendar.

    Returns:
        A compact JWT, valid for settings.calendar_connect_state_ttl_minutes.

    Raises:
        CalendarOAuthError: If the session secret is not configured.
    """
    if not settings.session_secret:
        raise CalendarOAuthError("SESSION_SECRET is not configured.")
    now = datetime.now(UTC)
    expires_at = now + timedelta(minutes=settings.calendar_connect_state_ttl_minutes)
    payload = {
        "sub": str(user_id),
        "aud": _STATE_AUDIENCE,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
        "nonce": secrets.token_urlsafe(16),
    }
    return jwt.encode(payload, settings.session_secret, algorithm=_ALGORITHM)


def verify_state(state: str) -> UUID:
    """
    Check a state returned by Google and recover the user it names.

    Args:
        state: The `state` query param from the callback.

    Returns:
        The user id the state was issued for.

    Raises:
        CalendarOAuthError: If the state is expired, forged, malformed, or
            not a calendar-connect state.
    """
    if not settings.session_secret:
        raise CalendarOAuthError("SESSION_SECRET is not configured.")
    try:
        payload = jwt.decode(
            state,
            settings.session_secret,
            algorithms=[_ALGORITHM],
            audience=_STATE_AUDIENCE,
            options={"require": ["sub", "aud", "iat", "exp"]},
        )
        return UUID(payload["sub"])
    except (jwt.InvalidTokenError, ValueError, TypeError) as exc:
        raise CalendarOAuthError("Invalid or expired calendar-connect state") from exc


def build_authorization_url(state: str, code_challenge: str, login_hint: str | None = None) -> str:
    """
    Build the Google consent URL for read-only calendar access.

    Args:
        state: A signed state from issue_state().
        code_challenge: The app's PKCE S256 challenge (base64url SHA-256 of
            the verifier it keeps).
        login_hint: The user's email, so Google preselects that account.

    Returns:
        The full accounts.google.com authorization URL.

    Raises:
        CalendarOAuthError: If client credentials are not configured.
    """
    if not is_configured():
        raise CalendarOAuthError("Google OAuth client credentials are not configured.")
    params = {
        "response_type": "code",
        "client_id": settings.google_client_id,
        "redirect_uri": redirect_uri(),
        "scope": CALENDAR_SCOPE,
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        # offline + consent => Google returns a refresh token so we can
        # keep reading events after the access token expires.
        "access_type": "offline",
        "prompt": "consent",
    }
    if login_hint:
        params["login_hint"] = login_hint
    return f"{_AUTH_URL}?{urlencode(params)}"


def exchange_code(code: str, code_verifier: str) -> dict:
    """
    Trade an authorization code for calendar credentials.

    Args:
        code: The authorization code Google sent to the callback.
        code_verifier: The PKCE verifier the app kept for this connect.

    Returns:
        A dict ready for GoogleCalendarTokensRepository.upsert():
        access_token, refresh_token, token_uri, client_id, client_secret,
        scopes, expiry (ISO 8601 or None).

    Raises:
        CalendarOAuthError: If the exchange fails, returns no access token,
            or the user unticked the calendar permission on the consent screen.
    """
    if not is_configured():
        raise CalendarOAuthError("Google OAuth client credentials are not configured.")
    data = _post_token_request(code, code_verifier)

    access_token = data.get("access_token")
    if not access_token:
        raise CalendarOAuthError("Google response did not include an access_token")
    granted = str(data.get("scope", "")).split()
    if CALENDAR_SCOPE not in granted:
        raise CalendarScopeDeniedError("Calendar access was not granted")

    return {
        "access_token": access_token,
        "refresh_token": data.get("refresh_token"),
        "token_uri": _TOKEN_URL,
        "client_id": settings.google_client_id,
        "client_secret": settings.google_client_secret,
        "scopes": " ".join(granted),
        "expiry": _expiry_from(data.get("expires_in")),
    }


def revoke_token(token: str) -> bool:
    """
    Ask Google to revoke a token (best-effort, used on disconnect).

    Args:
        token: A refresh or access token.

    Returns:
        True if Google confirmed the revocation, False on any failure.
    """
    try:
        response = requests.post(
            _REVOKE_URL,
            data={"token": token},
            timeout=settings.google_http_timeout_seconds,
        )
    except requests.RequestException:
        logger.warning("calendar: network error revoking Google token", exc_info=True)
        return False
    if not response.ok:
        logger.info("calendar: Google token revoke returned %s", response.status_code)
    return response.ok


def _post_token_request(code: str, code_verifier: str) -> dict:
    """POST the code and PKCE verifier to Google's token endpoint; return the JSON body."""
    try:
        response = requests.post(
            _TOKEN_URL,
            data={
                "code": code,
                "code_verifier": code_verifier,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": redirect_uri(),
                "grant_type": "authorization_code",
            },
            timeout=settings.google_http_timeout_seconds,
        )
    except requests.RequestException as exc:
        logger.exception("Network error exchanging calendar OAuth code")
        raise CalendarOAuthError("Network error contacting Google") from exc

    if not response.ok:
        logger.error(
            "Calendar token endpoint returned %s: %s",
            response.status_code,
            response.text[:500],
        )
        raise CalendarOAuthError(
            f"Google rejected the authorization code (status {response.status_code})"
        )
    try:
        return response.json()
    except ValueError as exc:
        raise CalendarOAuthError("Google token response was not JSON") from exc


def _expiry_from(expires_in: object) -> str | None:
    """Turn Google's relative expires_in (seconds) into an absolute ISO timestamp."""
    if isinstance(expires_in, int | float):
        return (datetime.now(UTC) + timedelta(seconds=expires_in)).isoformat()
    return None
