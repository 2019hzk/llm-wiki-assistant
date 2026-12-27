from fastapi import APIRouter, BackgroundTasks, File, Query, UploadFile

from app.api.deps import DbSession, SessionFactory, VaultWriteLock
from app.modules.capture.schemas import (
    CaptureHistoryResponse,
    CaptureNoteRequest,
    CaptureUrlRequest,
    HistoryFilter,
    IngestJobResponse,
)
from app.modules.capture.service import CaptureService

router = APIRouter(tags=["capture"])
_service = CaptureService()


@router.post("/capture/url", response_model=IngestJobResponse)
async def capture_url(
    req: CaptureUrlRequest,
    background_tasks: BackgroundTasks,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> IngestJobResponse:
    job = await _service.capture_url(session_factory, payload=req, vault_lock=vault_lock)
    background_tasks.add_task(
        _service.run_ingest, session_factory, job_id=job.id, vault_lock=vault_lock
    )
    return job


@router.post("/capture/note", response_model=IngestJobResponse)
async def capture_note(
    req: CaptureNoteRequest,
    background_tasks: BackgroundTasks,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> IngestJobResponse:
    job = await _service.capture_note(session_factory, payload=req, vault_lock=vault_lock)
    background_tasks.add_task(
        _service.run_ingest, session_factory, job_id=job.id, vault_lock=vault_lock
    )
    return job


@router.post("/capture/file", response_model=IngestJobResponse)
async def capture_file(
    background_tasks: BackgroundTasks,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
    file: UploadFile = File(...),
) -> IngestJobResponse:
    raw_bytes = await file.read()
    job = await _service.capture_file(
        session_factory,
        filename=file.filename or "upload.md",
        raw_bytes=raw_bytes,
        vault_lock=vault_lock,
    )
    background_tasks.add_task(
        _service.run_ingest, session_factory, job_id=job.id, vault_lock=vault_lock
    )
    return job


@router.get("/capture/history", response_model=CaptureHistoryResponse)
async def capture_history(
    session: DbSession,
    *,
    q: str = Query(default="", max_length=200),
    state: HistoryFilter = "all",
    limit: int = Query(default=10, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> CaptureHistoryResponse:
    return await _service.history(session, q=q, state=state, limit=limit, offset=offset)


@router.get("/jobs", response_model=list[IngestJobResponse])
async def list_jobs(
    session: DbSession,
    limit: int = Query(default=30, ge=1, le=200),
) -> list[IngestJobResponse]:
    return await _service.list_jobs(session, limit=limit)


@router.get("/jobs/{job_id}", response_model=IngestJobResponse)
async def get_job(job_id: str, session: DbSession) -> IngestJobResponse:
    return await _service.get_job(session, job_id=job_id)


@router.post("/jobs/{job_id}/retry", response_model=IngestJobResponse)
async def retry_job(
    job_id: str,
    background_tasks: BackgroundTasks,
    session: DbSession,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> IngestJobResponse:
    job = await _service.retry_job(session, job_id=job_id)
    background_tasks.add_task(
        _service.run_ingest, session_factory, job_id=job.id, vault_lock=vault_lock
    )
    return job
