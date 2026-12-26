from fastapi import APIRouter, Query

from app.api.deps import SessionFactory, VaultWriteLock
from app.modules.history.schemas import (
    CommitDiffResponse,
    CommitSummary,
    RevertCommitResponse,
)
from app.modules.history.service import HistoryService

router = APIRouter(tags=["history"])
_service = HistoryService()


@router.get("/history", response_model=list[CommitSummary])
async def list_history(
    session_factory: SessionFactory,
    limit: int = Query(default=40, ge=1, le=200),
) -> list[CommitSummary]:
    return await _service.list_commits(session_factory, limit=limit)


@router.get("/history/{commit_hash}/diff", response_model=CommitDiffResponse)
async def get_history_diff(
    commit_hash: str,
    session_factory: SessionFactory,
) -> CommitDiffResponse:
    return await _service.get_commit_diff(session_factory, commit_hash=commit_hash)


@router.post("/history/{commit_hash}/revert", response_model=RevertCommitResponse)
async def revert_history_commit(
    commit_hash: str,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> RevertCommitResponse:
    return await _service.revert_commit(
        session_factory,
        commit_hash=commit_hash,
        vault_lock=vault_lock,
    )
