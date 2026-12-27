from datetime import datetime, time, timedelta

import httpx
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.modules.capture.models import IngestJob
from app.modules.videos.models import MediaVideo
from app.modules.wiki.models import PageLink, WikiPage


async def test_overview_counts_valid_links_and_successful_local_day_jobs(
    api_client: httpx.AsyncClient,
    concurrent_session_factory: async_sessionmaker[AsyncSession],
) -> None:
    midnight = datetime.combine(datetime.now().date(), time.min).astimezone()
    jobs = [
        IngestJob(id=str(i), raw_path=f"raw/{i}.md", status="done", finished_at=midnight)
        for i in range(31)
    ]
    async with concurrent_session_factory.begin() as session:
        session.add_all(jobs)
        session.add_all(
            [
                IngestJob(id="failed", raw_path="error.md", status="failed", finished_at=midnight),
                IngestJob(
                    id="old",
                    raw_path="old.md",
                    status="done",
                    finished_at=midnight - timedelta(seconds=1),
                ),
                WikiPage(path="a", title="A", category="topics", content_hash="a"),
                WikiPage(path="b", title="B", category="topics", content_hash="b"),
                PageLink(source_path="a", target_path="b"),
                PageLink(source_path="b", target_path="missing"),
                MediaVideo(id="v", title="V", filename="v.mp4", file_path="v.mp4"),
            ]
        )

    response = await api_client.get("/api/v1/wiki/overview")
    assert response.status_code == 200
    assert response.json() == {"pages": 2, "links": 1, "videos": 1, "ingested_today": 31}
