"""
focus.py — FastAPI routes for focus rules (ADR-0029).

  GET    /focus/today           today's guarded blocks + distraction targets
  GET    /focus/targets         the user's distraction targets
  POST   /focus/targets         add one (409 if it exists or the cap is hit)
  DELETE /focus/targets/{id}    remove one
  POST   /focus/events          record an outcome (went_back / moved /
                                snoozed / dismissed) for a guarded block

/focus/today takes `?timezone=` (IANA name) to decide which day "today"
is. Missing or unknown falls back to UTC.

POST /focus/events accepts the outcome and nothing else. Detection of
distracting apps and sites stays on the device.
"""

import sqlite3
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from app.database import get_db
from app.models.focus import (
    DistractionTargetCreate,
    DistractionTargetResponse,
    FocusEventCreate,
    FocusEventResponse,
    FocusTodayResponse,
)
from app.models.user import UserResponse
from app.repositories.commitment_repository import CommitmentRepository
from app.repositories.focus_repository import DuplicateTargetError, FocusRepository
from app.routes.auth import current_user
from app.services.focus_service import FocusService, FutureEventError, TargetLimitError
from app.services.timezone_utils import resolve_timezone

router = APIRouter(prefix="/focus", tags=["focus"])


def _build_service(conn: sqlite3.Connection = Depends(get_db)) -> FocusService:
    """Construct a FocusService for one request."""
    return FocusService(FocusRepository(conn), CommitmentRepository(conn))


@router.get("/today", response_model=FocusTodayResponse)
def get_today(
    timezone: str | None = None,
    user: UserResponse = Depends(current_user),
    service: FocusService = Depends(_build_service),
) -> FocusTodayResponse:
    """Today's guarded blocks and the user's distraction targets."""
    return service.today(user.id, resolve_timezone(timezone))


@router.get("/targets", response_model=list[DistractionTargetResponse])
def list_targets(
    user: UserResponse = Depends(current_user),
    service: FocusService = Depends(_build_service),
) -> list[DistractionTargetResponse]:
    """List the user's distraction targets."""
    return service.list_targets(user.id)


@router.post(
    "/targets", response_model=DistractionTargetResponse, status_code=status.HTTP_201_CREATED
)
def add_target(
    payload: DistractionTargetCreate,
    user: UserResponse = Depends(current_user),
    service: FocusService = Depends(_build_service),
) -> DistractionTargetResponse:
    """Add an app (Android package) or site (bare domain) the user calls distracting."""
    try:
        return service.add_target(user.id, payload)
    except (DuplicateTargetError, TargetLimitError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.delete("/targets/{target_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_target(
    target_id: UUID,
    user: UserResponse = Depends(current_user),
    service: FocusService = Depends(_build_service),
) -> None:
    """Remove a distraction target."""
    if not service.delete_target(user.id, target_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=f"Target {target_id} not found"
        )


@router.post("/events", response_model=FocusEventResponse, status_code=status.HTTP_201_CREATED)
def record_event(
    payload: FocusEventCreate,
    user: UserResponse = Depends(current_user),
    service: FocusService = Depends(_build_service),
) -> FocusEventResponse:
    """Record what the user did when a guarded block caught a distraction."""
    try:
        event = service.record_event(user.id, payload)
    except FutureEventError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=f"Block {payload.block_id} not found"
        )
    return event
