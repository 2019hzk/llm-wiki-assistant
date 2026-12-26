from fastapi import APIRouter, Query

from app.api.deps import DbSession, SessionFactory
from app.modules.lint.schemas import (
    LintReportHistoryItem,
    LintReportResponse,
    LintRunRequest,
)
from app.modules.lint.service import LintService

router = APIRouter(tags=["lint"])
_service = LintService()


@router.post("/lint/run", response_model=LintReportResponse)
async def run_lint(
    req: LintRunRequest,
    session_factory: SessionFactory,
) -> LintReportResponse:
    return await _service.run_lint(session_factory, use_ai=req.use_ai, persist=True)


@router.get("/lint/latest", response_model=LintReportResponse)
async def get_latest_lint(session_factory: SessionFactory) -> LintReportResponse:
    return await _service.get_latest_lint(session_factory)


@router.get("/lint/history", response_model=list[LintReportHistoryItem])
async def list_lint_history(
    session: DbSession,
    limit: int = Query(default=20, ge=1, le=100),
) -> list[LintReportHistoryItem]:
    return await _service.list_history(session, limit=limit)
