from collections.abc import Sequence

from sqlalchemy import desc, select, update

from app.core.database import BaseRepository, utcnow
from app.modules.capture.models import IngestJob


class CaptureRepository(BaseRepository[IngestJob]):
    model = IngestJob

    async def list_recent(self, *, limit: int = 30) -> Sequence[IngestJob]:
        stmt = select(IngestJob).order_by(desc(IngestJob.created_at)).limit(limit)
        return (await self.session.execute(stmt)).scalars().all()

    async def get_touched_pages_by_ids(
        self, job_ids: Sequence[str]
    ) -> dict[str, list[str]]:
        if not job_ids:
            return {}
        stmt = select(IngestJob.id, IngestJob.touched_pages).where(
            IngestJob.id.in_(list(job_ids))
        )
        rows = (await self.session.execute(stmt)).all()
        return {job_id: list(pages or []) for job_id, pages in rows}

    async def mark_stranded_jobs_failed(self, *, reason: str) -> int:
        now = utcnow()
        stmt = (
            update(IngestJob)
            .where(IngestJob.status.in_(["planning", "compiling"]))
            .values(
                status="failed",
                stage_detail="服务重启中断",
                error_message=reason,
                finished_at=now,
                updated_at=now,
            )
        )
        result = await self.session.execute(stmt)
        await self.session.flush()
        return int(getattr(result, "rowcount", 0) or 0)
