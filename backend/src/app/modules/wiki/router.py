from fastapi import APIRouter, Query

from app.api.deps import DbSession, SessionFactory, VaultWriteLock
from app.modules.wiki.schemas import (
    ReindexResponse,
    UpdateWikiPageRequest,
    UpdateWikiPageResponse,
    WikiGraphResponse,
    WikiOverviewResponse,
    WikiPageDetailResponse,
    WikiSearchResponse,
    WikiTreeResponse,
)
from app.modules.wiki.service import WikiService

router = APIRouter(tags=["wiki"])
_service = WikiService()


@router.get("/wiki/overview", response_model=WikiOverviewResponse)
async def get_wiki_overview(session: DbSession) -> WikiOverviewResponse:
    return await _service.get_overview(session)


@router.get("/wiki/tree", response_model=WikiTreeResponse)
async def get_wiki_tree(session: DbSession) -> WikiTreeResponse:
    return await _service.get_tree(session)


@router.get("/wiki/page", response_model=WikiPageDetailResponse)
async def get_wiki_page(
    session: DbSession,
    path: str = Query(..., description="Relative path such as concepts/llm-wiki.md or raw/..."),
) -> WikiPageDetailResponse:
    return await _service.get_page(session, path=path)


@router.put("/wiki/page", response_model=UpdateWikiPageResponse)
async def update_wiki_page(
    req: UpdateWikiPageRequest,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> UpdateWikiPageResponse:
    return await _service.update_page(session_factory, payload=req, vault_lock=vault_lock)


@router.get("/wiki/graph", response_model=WikiGraphResponse)
async def get_wiki_graph(session: DbSession) -> WikiGraphResponse:
    return await _service.get_graph(session)


@router.get("/search", response_model=WikiSearchResponse)
async def search_wiki(
    session: DbSession,
    q: str = Query(..., min_length=1),
) -> WikiSearchResponse:
    return await _service.search(session, query=q)


@router.post("/reindex", response_model=ReindexResponse)
async def reindex_vault(
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> ReindexResponse:
    return await _service.reindex(session_factory, vault_lock=vault_lock)
