from datetime import datetime, time, timedelta

import httpx
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.modules.capture.models import IngestJob
from app.modules.wiki.models import WikiPage


async def test_history_search_pagination_and_global_totals(
    api_client: httpx.AsyncClient,
    concurrent_session_factory: async_sessionmaker[AsyncSession],
) -> None:
    midnight = datetime.combine(datetime.now().date(), time.min).astimezone()
    path = "concepts/sound.md"
    async with concurrent_session_factory.begin() as session:
        session.add(WikiPage(path=path, title="音源分离", category="concepts", content_hash="1"))
        for i in range(35):
            session.add(
                IngestJob(
                    id=f"job-{i}",
                    title="AI_100% 音源" if i == 0 else "AI 100 资料",
                    raw_path=f"raw/{i}.md",
                    touched_pages=[path] if i == 0 else [],
                    status=("pending", "planning", "compiling", "failed")[i - 31]
                    if i >= 31 else "done",
                    created_at=midnight - timedelta(seconds=30 - i),
                )
            )

    url = "/api/v1/capture/history"
    result = await api_client.get(url, params={"q": "ai_100%", "state": "done"})
    assert result.status_code == 200
    data = result.json()
    assert data["total"] == 1 and data["items"][0]["id"] == "job-0"
    assert data["pages"][path]["title"] == "音源分离"
    assert (data["today"], data["processing"], data["done"]) == (5, 3, 31)
    page = (await api_client.get(url, params={"offset": 30, "limit": 10})).json()
    assert page["total"] == 35 and len(page["items"]) == 5
    assert page["items"][-1]["id"] == "job-0"
    active = (await api_client.get(url, params={"state": "processing"})).json()
    assert active["total"] == 3 and active["pages"] == {}
    assert (await api_client.get(url, params={"state": "failed"})).json()["total"] == 1
    assert (await api_client.get(url, params={"state": "invalid"})).status_code == 422
