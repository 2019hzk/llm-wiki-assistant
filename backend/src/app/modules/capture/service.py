import asyncio
import uuid
from collections.abc import Sequence
from datetime import datetime, time, timedelta

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agents.workflows.ingest.workflow import IngestWorkflow
from app.core.exceptions import ValidationDomainError
from app.core.vault import VaultManager
from app.modules.capture.models import IngestJob
from app.modules.capture.repository import CaptureRepository
from app.modules.capture.schemas import (
    CaptureHistoryPage,
    CaptureHistoryResponse,
    CaptureNoteRequest,
    CaptureUrlRequest,
    HistoryFilter,
    IngestJobResponse,
)
from app.modules.capture.scraper import (
    extract_upload_content,
    fetch_url_as_markdown,
    save_raw_document,
)
from app.modules.settings.service import SettingsService
from app.modules.wiki.service import WikiService


def serialize_ingest_job(job: IngestJob) -> IngestJobResponse:
    return IngestJobResponse(
        id=job.id,
        raw_path=job.raw_path,
        title=job.title,
        source_type=job.source_type,
        status=job.status,
        stage_detail=job.stage_detail,
        plan_json=job.plan_json,
        touched_pages=list(job.touched_pages or []),
        commit_hash=job.commit_hash,
        error_message=job.error_message,
        token_usage=job.token_usage_json,
        created_at=job.created_at.isoformat() if job.created_at else None,
        finished_at=job.finished_at.isoformat() if job.finished_at else None,
    )


class CaptureService:
    """Domain service owning raw capture, ingest jobs, and cross-module job creation."""

    def __init__(
        self,
        settings_service: SettingsService | None = None,
        wiki_service: WikiService | None = None,
    ) -> None:
        self._settings = settings_service or SettingsService()
        self._wiki = wiki_service or WikiService(self._settings)
        self._workflow = IngestWorkflow(
            settings_service=self._settings, wiki_service=self._wiki
        )

    async def create_job_in_session(
        self,
        session: AsyncSession,
        *,
        raw_path: str,
        title: str,
        source_type: str,
    ) -> IngestJob:
        job = IngestJob(
            id=f"job_{uuid.uuid4().hex[:12]}",
            raw_path=raw_path,
            title=title,
            source_type=source_type,
            status="pending",
        )
        return await CaptureRepository(session).add(job)

    async def get_touched_pages_map(
        self, session: AsyncSession, job_ids: Sequence[str]
    ) -> dict[str, list[str]]:
        return await CaptureRepository(session).get_touched_pages_by_ids(job_ids)

    async def get_job_status(
        self, session: AsyncSession, *, job_id: str
    ) -> tuple[str, str | None] | None:
        job = await CaptureRepository(session).get(job_id)
        if job is None:
            return None
        return job.status, job.error_message

    async def save_raw_and_enqueue(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        title: str,
        content: str,
        source_type: str,
        vault_lock: asyncio.Lock,
        source_url: str | None = None,
    ) -> IngestJobResponse:
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
        vault = VaultManager(cfg.vault_path)
        async with vault_lock:
            await vault.ensure_initialized_async()
            _, raw_path = await asyncio.to_thread(
                save_raw_document,
                vault,
                title=title,
                content=content,
                source_type=source_type,
                source_url=source_url,
            )
        async with session_factory() as session:
            job = await self.create_job_in_session(
                session, raw_path=raw_path, title=title, source_type=source_type
            )
            await session.commit()
            return serialize_ingest_job(job)

    async def capture_url(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        payload: CaptureUrlRequest,
        vault_lock: asyncio.Lock,
    ) -> IngestJobResponse:
        url_str = str(payload.url)
        title, markdown_body = await fetch_url_as_markdown(url_str)
        if payload.note and payload.note.strip():
            markdown_body = f"> **采集备注**：{payload.note.strip()}\n\n{markdown_body}"
        return await self.save_raw_and_enqueue(
            session_factory,
            title=title,
            content=markdown_body,
            source_type="url",
            source_url=url_str,
            vault_lock=vault_lock,
        )

    async def capture_note(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        payload: CaptureNoteRequest,
        vault_lock: asyncio.Lock,
    ) -> IngestJobResponse:
        if not payload.content.strip():
            raise ValidationDomainError("笔记内容不能为空")
        title = payload.title.strip() or payload.content.strip().splitlines()[0][:40]
        return await self.save_raw_and_enqueue(
            session_factory,
            title=title,
            content=payload.content,
            source_type="note",
            vault_lock=vault_lock,
        )

    async def capture_file(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        filename: str,
        raw_bytes: bytes,
        vault_lock: asyncio.Lock,
    ) -> IngestJobResponse:
        source_type, content = await extract_upload_content(filename, raw_bytes)
        title = filename.rsplit(".", 1)[0]
        return await self.save_raw_and_enqueue(
            session_factory,
            title=title,
            content=content,
            source_type=source_type,
            vault_lock=vault_lock,
        )

    async def list_jobs(
        self, session: AsyncSession, *, limit: int = 30
    ) -> list[IngestJobResponse]:
        rows = await CaptureRepository(session).list_recent(limit=limit)
        return [serialize_ingest_job(r) for r in rows]

    async def history(
        self, session: AsyncSession, *, q: str, state: HistoryFilter, limit: int, offset: int
    ) -> CaptureHistoryResponse:
        repository = CaptureRepository(session)
        midnight = datetime.combine(datetime.now().date(), time.min)
        jobs, counts = await repository.history(
            q=q.strip(),
            state=state,
            limit=limit,
            offset=offset,
            start=midnight.astimezone(),
            end=(midnight + timedelta(days=1)).astimezone(),
        )
        pages = await repository.linked_pages({p for job in jobs for p in job.touched_pages or []})
        return CaptureHistoryResponse(
            items=[serialize_ingest_job(job) for job in jobs],
            pages={
                path: CaptureHistoryPage(title=title, summary=summary)
                for path, (title, summary) in pages.items()
            },
            total=counts["total"],
            today=counts["today"],
            processing=counts["processing"],
            done=counts["done"],
        )

    async def get_job(self, session: AsyncSession, *, job_id: str) -> IngestJobResponse:
        job = await CaptureRepository(session).get_or_raise(job_id)
        return serialize_ingest_job(job)

    async def retry_job(self, session: AsyncSession, *, job_id: str) -> IngestJobResponse:
        job = await CaptureRepository(session).get_or_raise(job_id)
        job.status = "pending"
        job.stage_detail = "等待重新编译"
        job.error_message = None
        job.finished_at = None
        await session.commit()
        return serialize_ingest_job(job)

    async def recover_stranded_jobs(self, session: AsyncSession) -> int:
        count = await CaptureRepository(session).mark_stranded_jobs_failed(
            reason="服务重启导致任务中断，请点击重试"
        )
        await session.commit()
        return count

    async def run_ingest(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        job_id: str,
        vault_lock: asyncio.Lock,
    ) -> None:
        await self._workflow.execute(session_factory, job_id=job_id, vault_lock=vault_lock)
