from collections.abc import Sequence

from sqlalchemy import desc, func, or_, select, update

from app.core.database import BaseRepository, utcnow
from app.modules.videos.models import MediaVideo


class VideoRepository(BaseRepository[MediaVideo]):
    model = MediaVideo

    async def list_videos(
        self,
        *,
        query: str = "",
        limit: int = 100,
    ) -> Sequence[MediaVideo]:
        stmt = select(MediaVideo).order_by(desc(MediaVideo.created_at))
        cleaned = query.strip()
        if cleaned:
            pat = f"%{cleaned}%"
            stmt = stmt.where(
                or_(
                    MediaVideo.title.ilike(pat),
                    MediaVideo.source_author.ilike(pat),
                    MediaVideo.transcript_text.ilike(pat),
                    MediaVideo.notes.ilike(pat),
                )
            )
        return (await self.session.execute(stmt.limit(limit))).scalars().all()

    async def get_by_external_id(self, external_id: str) -> MediaVideo | None:
        if not external_id:
            return None
        stmt = (
            select(MediaVideo)
            .where(MediaVideo.source_external_id == external_id)
            .order_by(desc(MediaVideo.created_at))
            .limit(1)
        )
        return (await self.session.execute(stmt)).scalars().first()

    async def get_imported_external_map(
        self, external_ids: Sequence[str]
    ) -> dict[str, str]:
        valid_ids = [eid for eid in external_ids if eid]
        if not valid_ids:
            return {}
        stmt = select(MediaVideo.source_external_id, MediaVideo.id).where(
            MediaVideo.source_external_id.in_(valid_ids),
            MediaVideo.status != "failed",
        )
        rows = (await self.session.execute(stmt)).all()
        return {str(ext_id): str(vid_id) for ext_id, vid_id in rows if ext_id}

    async def count_videos(self) -> int:
        res = await self.session.execute(select(func.count(MediaVideo.id)))
        return int(res.scalar_one() or 0)

    async def mark_stranded_videos_failed(self, *, reason: str) -> int:
        stmt = (
            update(MediaVideo)
            .where(MediaVideo.status.in_(["downloading", "transcribing", "ingesting"]))
            .values(
                status="failed",
                error_message=reason,
                updated_at=utcnow(),
            )
        )
        result = await self.session.execute(stmt)
        await self.session.flush()
        return int(getattr(result, "rowcount", 0) or 0)
