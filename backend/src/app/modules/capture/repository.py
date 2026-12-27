from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import and_, desc, func, select, true, update

from app.core.database import BaseRepository, utcnow
from app.modules.capture.models import IngestJob
from app.modules.capture.schemas import HistoryFilter
from app.modules.wiki.models import WikiPage


class CaptureRepository(BaseRepository[IngestJob]):
    model = IngestJob

    async def list_recent(self, *, limit: int = 30) -> Sequence[IngestJob]:
        stmt = select(IngestJob).order_by(desc(IngestJob.created_at)).limit(limit)
        return (await self.session.execute(stmt)).scalars().all()

    async def history(
        self,
        *,
        q: str,
        state: HistoryFilter,
        limit: int,
        offset: int,
        start: datetime,
        end: datetime,
    ) -> tuple[Sequence[IngestJob], dict[str, int]]:
        processing = IngestJob.status.in_(("pending", "planning", "compiling"))
        filters = []
        if q:
            filters.append(IngestJob.title.icontains(q, autoescape=True))
        if state != "all":
            filters.append(processing if state == "processing" else IngestJob.status == state)
        matches = and_(true(), *filters)
        # Only the result count follows search/filter; header totals cover the full inbox.
        counts = select(
            func.count().filter(matches).label("total"),
            func.count()
            .filter(IngestJob.created_at >= start, IngestJob.created_at < end)
            .label("today"),
            func.count().filter(processing).label("processing"),
            func.count().filter(IngestJob.status == "done").label("done"),
        ).select_from(IngestJob)
        totals = (await self.session.execute(counts)).mappings().one()
        stmt = (
            select(IngestJob)
            .where(matches)
            .order_by(IngestJob.created_at.desc(), IngestJob.id.desc())
            .offset(offset)
            .limit(limit)
        )
        jobs = (await self.session.scalars(stmt)).all()
        return jobs, {key: int(value) for key, value in totals.items()}

    async def linked_pages(self, paths: set[str]) -> dict[str, tuple[str, str]]:
        if not paths:
            return {}
        stmt = select(WikiPage.path, WikiPage.title, WikiPage.summary).where(
            WikiPage.path.in_(paths)
        )
        return {path: (title, summary) for path, title, summary in await self.session.execute(stmt)}

    async def get_touched_pages_by_ids(self, job_ids: Sequence[str]) -> dict[str, list[str]]:
        if not job_ids:
            return {}
        stmt = select(IngestJob.id, IngestJob.touched_pages).where(IngestJob.id.in_(list(job_ids)))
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
