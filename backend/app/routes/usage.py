"""
usage.py — FastAPI routes for the private usage log (ADR-0036).

  GET  /usage/settings   is the log on for this account? (session)
  POST /usage/events     upload a batch of events (session)
  GET  /usage/events     raw events for ?start=&end= local dates (reader)
  GET  /usage/summary    one local day, aggregated, ?date= (reader)

"Session" means the app's normal bearer session token. "Reader" also
accepts USAGE_REPORT_TOKEN, which reads only the USAGE_REPORT_EMAIL
account, so a script can pull the owner's summary without a phone
session. Either way a caller only ever sees one account's events: the
user comes from the credential, never from a parameter.

Only the owner account (USAGE_REPORT_EMAIL) is ever logged: for anyone
else settings answer enabled=false and uploads store nothing.

Reads take `?timezone=` (IANA) to decide where local days begin;
missing or unknown falls back to UTC.
"""

import sqlite3
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, status

from app.database import get_db
from app.models.usage import (
    UsageBatchIn,
    UsageDaySummary,
    UsageEventsResponse,
    UsageIngestResponse,
    UsageSettingsResponse,
)
from app.models.user import UserResponse
from app.repositories.usage_repository import UsageRepository
from app.repositories.user_repository import UserRepository
from app.routes.auth import bearer_token, current_user
from app.services.timezone_utils import resolve_timezone
from app.services.usage_report_auth import UsageReportAuth
from app.services.usage_service import DateRangeError, UsageService

router = APIRouter(prefix="/usage", tags=["usage"])


def _build_service(conn: sqlite3.Connection = Depends(get_db)) -> UsageService:
    """Construct a UsageService for one request."""
    return UsageService(UsageRepository(conn))


def _build_users(conn: sqlite3.Connection = Depends(get_db)) -> UserRepository:
    """Construct the user lookup for one request."""
    return UserRepository(conn)


def usage_reader(
    authorization: Annotated[str | None, Header()] = None,
    users: UserRepository = Depends(_build_users),
) -> UserResponse:
    """
    The account whose usage log this request may read.

    The report token resolves to the configured owner; anything else must
    be a valid session token and resolves to its own user.

    Raises:
        401 if the credential is neither, or the owner hasn't signed in yet.
    """
    if UsageReportAuth.is_report_token(bearer_token(authorization)):
        owner = UsageReportAuth(users).owner()
        if owner is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="USAGE_REPORT_EMAIL is unset or that account has not signed in",
            )
        return owner
    return current_user(authorization, users)


@router.get("/settings", response_model=UsageSettingsResponse)
def get_settings(
    user: UserResponse = Depends(current_user),
    service: UsageService = Depends(_build_service),
) -> UsageSettingsResponse:
    """Whether the app should collect usage events for this account."""
    return service.settings(user)


@router.post("/events", response_model=UsageIngestResponse)
def upload_events(
    payload: UsageBatchIn,
    user: UserResponse = Depends(current_user),
    service: UsageService = Depends(_build_service),
) -> UsageIngestResponse:
    """Store a batch of usage events for the signed-in user."""
    try:
        return service.ingest(user, payload)
    except sqlite3.DatabaseError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Could not store events"
        ) from exc


@router.get("/events", response_model=UsageEventsResponse)
def list_events(
    start: date,
    end: date | None = None,
    timezone: str | None = None,
    user: UserResponse = Depends(usage_reader),
    service: UsageService = Depends(_build_service),
) -> UsageEventsResponse:
    """Raw events for local days start..end (end defaults to start)."""
    try:
        return service.events(user.id, start, end or start, resolve_timezone(timezone))
    except DateRangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc


@router.get("/summary", response_model=UsageDaySummary)
def get_summary(
    day: date | None = None,
    timezone: str | None = None,
    user: UserResponse = Depends(usage_reader),
    service: UsageService = Depends(_build_service),
) -> UsageDaySummary:
    """One local day's usage summary (`?day=YYYY-MM-DD`, default today)."""
    return service.summary(user, day, resolve_timezone(timezone))
