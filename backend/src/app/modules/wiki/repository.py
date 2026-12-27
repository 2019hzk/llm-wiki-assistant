from collections.abc import Sequence
from typing import Any

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.wiki.models import PageLink, WikiPage


class WikiRepository:
    """Async repository owning pages and page_links derived index tables."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def list_all_pages(self) -> Sequence[WikiPage]:
        stmt = select(WikiPage).order_by(WikiPage.title)
        return (await self.session.execute(stmt)).scalars().all()

    async def list_all_links(self) -> Sequence[PageLink]:
        return (await self.session.execute(select(PageLink))).scalars().all()

    async def count_pages(self) -> int:
        res = await self.session.execute(select(func.count(WikiPage.path)))
        return int(res.scalar_one() or 0)

    async def get_page(self, path: str) -> WikiPage | None:
        return await self.session.get(WikiPage, path)

    async def search_pages(self, query: str, *, limit: int = 20) -> Sequence[WikiPage]:
        pattern = f"%{query}%"
        stmt = (
            select(WikiPage)
            .where(
                or_(
                    WikiPage.title.ilike(pattern),
                    WikiPage.summary.ilike(pattern),
                    WikiPage.body.ilike(pattern),
                )
            )
            .limit(limit)
        )
        return (await self.session.execute(stmt)).scalars().all()

    async def search_by_vector(
        self, query_embedding: list[float], *, limit: int = 10
    ) -> Sequence[WikiPage]:
        stmt = (
            select(WikiPage)
            .where(WikiPage.embedding.is_not(None))
            .order_by(WikiPage.embedding.cosine_distance(query_embedding))
            .limit(limit)
        )
        return (await self.session.execute(stmt)).scalars().all()

    async def get_backlink_pages(self, target_path: str) -> Sequence[WikiPage]:
        stmt = (
            select(WikiPage)
            .join(PageLink, PageLink.source_path == WikiPage.path)
            .where(PageLink.target_path == target_path)
        )
        return (await self.session.execute(stmt)).scalars().all()

    async def replace_index(
        self,
        pages: list[dict[str, Any]],
        links: set[tuple[str, str]],
    ) -> None:
        await self.session.execute(delete(PageLink))
        await self.session.execute(delete(WikiPage))
        for page_data in pages:
            self.session.add(WikiPage(**page_data))
        for src, dst in links:
            self.session.add(PageLink(source_path=src, target_path=dst))
        await self.session.flush()
