from collections.abc import Sequence

from sqlalchemy import desc, or_, select, update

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
                    MediaVideo.transcript_text.ilike(pat),
                    MediaVideo.notes.ilike(pat),
                )
            )
        return (await self.session.execute(stmt.limit(limit))).scalars().all()

    async def mark_stranded_videos_failed(self, *, reason: str) -> int:
        stmt = (
            update(MediaVideo)
            .where(MediaVideo.status.in_(["transcribing", "ingesting"]))
            .values(
                status="failed",
                error_message=reason,
                updated_at=utcnow(),
            )
        )
        result = await self.session.execute(stmt)
        await self.session.flush()
        return int(getattr(result, "rowcount", 0) or 0)
