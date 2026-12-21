from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.api.dependencies import require_idempotency_key
from app.api.exploration import (
    MergePlan,
    MergePreview,
    MergeResult,
    MergeSave,
    ProfileReport,
    SeriesInput,
    SeriesResult,
    VersionInput,
)
from app.api.request_context import get_request_id
from app.persistence.session import get_session
from app.security.auth import Principal, authenticate
from app.services.exploration import report, series
from app.services.merge import combine, save_merge

router = APIRouter(prefix="/projects/{project_id}", tags=["Datasets"])
User = Annotated[Principal, Depends(authenticate)]
DB = Annotated[Session, Depends(get_session)]


@router.post("/profile-report", operation_id="getProfileReport")
def profile_report(
    project_id: str, payload: VersionInput, principal: User, session: DB
) -> ProfileReport:
    return report(session, project_id, principal.subject_id, payload)


@router.post("/chart-series", operation_id="getChartSeries")
def chart_series(
    project_id: str, payload: SeriesInput, principal: User, session: DB
) -> SeriesResult:
    return series(session, project_id, principal.subject_id, payload)


@router.post("/merge/preview", operation_id="previewMerge")
def preview_merge(
    project_id: str, payload: MergePlan, principal: User, session: DB
) -> MergePreview:
    return combine(session, project_id, principal.subject_id, payload)[0]


@router.post("/merge/save", operation_id="saveMerge")
def confirm_merge(
    project_id: str,
    payload: MergeSave,
    principal: User,
    session: DB,
    request: Request,
    key: Annotated[str, Depends(require_idempotency_key)],
) -> MergeResult:
    return save_merge(
        session, project_id, principal.subject_id, payload, key, get_request_id(request)
    )
