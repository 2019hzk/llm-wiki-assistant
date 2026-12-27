import asyncio
import re
from collections import defaultdict
from collections.abc import Sequence
from datetime import UTC, datetime, time, timedelta
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.exceptions import ValidationDomainError
from app.core.vault import (
    VaultManager,
    extract_wikilinks,
    parse_markdown,
    render_markdown,
    sha256_text,
)
from app.modules.settings.service import SettingsService
from app.modules.wiki.models import PageLink, WikiPage
from app.modules.wiki.repository import WikiRepository
from app.modules.wiki.schemas import (
    BacklinkItem,
    GraphLink,
    GraphNode,
    RawFileSummary,
    ReindexResponse,
    UpdateWikiPageRequest,
    UpdateWikiPageResponse,
    WikiGraphResponse,
    WikiOverviewResponse,
    WikiPageDetailResponse,
    WikiPageSummary,
    WikiSearchHit,
    WikiSearchResponse,
    WikiTreeResponse,
)

DEFAULT_CATEGORIES = ("concepts", "topics", "entities")


def _extract_summary(meta: dict[str, Any], body: str) -> str:
    if meta.get("summary"):
        return str(meta["summary"]).strip()
    for line in body.splitlines():
        cleaned = _clean_summary_line(line)
        if len(cleaned) >= 6:
            return cleaned[:100]
    return ""


def _clean_summary_line(line: str) -> str:
    stripped = line.strip()
    if not stripped or stripped.startswith(("#", ">", "```")):
        return ""
    no_alias = re.sub(r"\[\[[^\]|]+\|([^\]]+)\]\]", r"\1", stripped)
    no_link = re.sub(r"\[\[([^\]]+)\]\]", r"\1", no_alias)
    return re.sub(r"[*_`]", "", no_link).strip()


def _parse_iso_timestamp(value: str) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
    except ValueError:
        return None


def _scan_vault_wiki(vault: VaultManager) -> tuple[list[dict[str, Any]], set[tuple[str, str]]]:
    pages: list[dict[str, Any]] = []
    links: set[tuple[str, str]] = set()
    for fp in vault.list_wiki_files():
        rel_path = fp.relative_to(vault.wiki_dir).as_posix()
        content = fp.read_text(encoding="utf-8", errors="replace")
        meta, body = parse_markdown(content)
        default_cat = rel_path.split("/")[0] if "/" in rel_path else "general"
        updated_str = str(meta.get("updated_at") or "")
        pages.append(
            {
                "path": rel_path,
                "title": str(meta.get("title") or fp.stem),
                "category": str(meta.get("category") or default_cat),
                "summary": _extract_summary(meta, body),
                "body": body,
                "updated_at": updated_str,
                "updated_at_ts": _parse_iso_timestamp(updated_str),
                "content_hash": sha256_text(content),
            }
        )
        for target in extract_wikilinks(body):
            if target != rel_path:
                links.add((rel_path, target))
    return pages, links


def _render_index_md(pages: list[dict[str, Any]]) -> str:
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for page in pages:
        grouped[page["category"]].append(page)
    ordered = list(DEFAULT_CATEGORIES) + [
        cat for cat in sorted(grouped) if cat not in DEFAULT_CATEGORIES
    ]
    lines = [
        "# Wiki Index",
        "",
        "> 本文件由 LLM Wiki 助手自动维护，作为全库导航目录与一句话摘要索引。",
        "",
    ]
    for cat in ordered:
        lines.extend(_format_index_section(cat, grouped.get(cat, [])))
    return "\n".join(lines)


def _format_index_section(category: str, items: list[dict[str, Any]]) -> list[str]:
    lines = [f"## {category}"]
    if not items:
        return [*lines, "*(暂无页面)*", ""]
    for item in sorted(items, key=lambda x: str(x["title"]).lower()):
        slug = item["path"][:-3] if item["path"].endswith(".md") else item["path"]
        summary = item.get("summary") or "暂无摘要"
        lines.append(f"- [[{slug}|{item['title']}]] — {summary}")
    lines.append("")
    return lines


def _build_snippet(body: str, fallback_summary: str, query: str) -> str:
    idx = body.lower().find(query.lower())
    if idx == -1:
        return fallback_summary
    start = max(0, idx - 45)
    end = min(len(body), idx + len(query) + 95)
    snippet = body[start:end].replace("\n", " ").strip()
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(body) else ""
    return f"{prefix}{snippet}{suffix}"


def _normalize_target_path(path: str) -> str:
    norm = path.replace("\\", "/").lstrip("/")
    if norm.startswith("wiki/"):
        norm = norm[5:]
    return norm if norm.endswith(".md") else f"{norm}.md"


def _read_page_from_vault(vault: VaultManager, raw_path: str) -> tuple[str, bool, bool, str]:
    norm = raw_path.replace("\\", "/").lstrip("/")
    is_raw = norm.startswith("raw/")
    special_names = ("index.md", "log.md", "schema.md", "wiki/index.md", "wiki/log.md")
    is_special = norm in special_names
    if is_raw or norm in ("schema.md", "wiki/index.md", "wiki/log.md"):
        return norm, is_raw, is_special, vault.read_text(norm, base="root")
    if norm in ("index.md", "log.md"):
        return norm, False, True, vault.read_text(norm, base="wiki")
    final_norm = norm if norm.endswith(".md") else f"{norm}.md"
    return final_norm, False, False, vault.read_text(final_norm, base="wiki")


class WikiService:
    """Domain service owning wiki pages, backlinks, search, graph, and index sync."""

    def __init__(self, settings_service: SettingsService | None = None) -> None:
        self._settings = settings_service or SettingsService()

    async def list_pages_and_links(
        self, session: AsyncSession
    ) -> tuple[Sequence[WikiPage], Sequence[PageLink]]:
        repo = WikiRepository(session)
        return await repo.list_all_pages(), await repo.list_all_links()

    async def sync_vault_to_db(
        self,
        session: AsyncSession,
        vault: VaultManager,
        *,
        regenerate_index: bool = True,
        embeddings_by_path: dict[str, list[float]] | None = None,
    ) -> dict[str, int]:
        pages, links = await asyncio.to_thread(_scan_vault_wiki, vault)
        if embeddings_by_path:
            for page in pages:
                vec = embeddings_by_path.get(page["path"])
                if vec is not None:
                    page["embedding"] = vec
        await WikiRepository(session).replace_index(pages, links)
        if regenerate_index:
            index_md = _render_index_md(pages)
            await asyncio.to_thread(vault.index_file.write_text, index_md, "utf-8")
        return {"pages": len(pages), "links": len(links)}

    async def get_backlinks_for_path(
        self, session: AsyncSession, *, path: str
    ) -> list[BacklinkItem]:
        rows = await WikiRepository(session).get_backlink_pages(_normalize_target_path(path))
        return [
            BacklinkItem(path=r.path, title=r.title, category=r.category, summary=r.summary)
            for r in rows
        ]

    async def hybrid_search(
        self,
        session: AsyncSession,
        *,
        query: str,
        query_embedding: list[float] | None = None,
        limit: int = 8,
    ) -> list[WikiSearchHit]:
        cleaned = query.strip()
        repo = WikiRepository(session)
        kw_rows = list(await repo.search_pages(cleaned, limit=limit)) if cleaned else []
        vec_rows = (
            list(await repo.search_by_vector(query_embedding, limit=limit))
            if query_embedding is not None
            else []
        )
        fused = _rrf_fuse_pages(kw_rows, vec_rows, limit=limit)
        return [
            WikiSearchHit(
                path=r.path,
                title=r.title,
                category=r.category,
                summary=r.summary,
                snippet=_build_snippet(r.body, r.summary, cleaned) if cleaned else r.summary,
                updated_at=r.updated_at,
            )
            for r in fused
        ]

    async def count_pages(self, session: AsyncSession) -> int:
        return await WikiRepository(session).count_pages()

    async def get_overview(self, session: AsyncSession) -> WikiOverviewResponse:
        # Use local calendar days, matching the timestamps written to the vault.
        midnight = datetime.combine(datetime.now().date(), time.min)
        counts = await WikiRepository(session).overview_counts(
            start=midnight.astimezone(),
            end=(midnight + timedelta(days=1)).astimezone(),
        )
        return WikiOverviewResponse(**counts)

    async def get_tree(self, session: AsyncSession) -> WikiTreeResponse:
        rows = await WikiRepository(session).list_all_pages()
        cfg = await self._settings.get_runtime_config(session)
        raw_items = await asyncio.to_thread(VaultManager(cfg.vault_path).list_raw_files)
        grouped: dict[str, list[WikiPageSummary]] = defaultdict(list)
        for row in rows:
            grouped[row.category].append(
                WikiPageSummary(
                    path=row.path,
                    title=row.title,
                    category=row.category,
                    summary=row.summary,
                    updated_at=row.updated_at,
                )
            )
        ordered = {cat: grouped.get(cat, []) for cat in DEFAULT_CATEGORIES}
        for cat, items in grouped.items():
            ordered.setdefault(cat, items)
        return WikiTreeResponse(
            categories=ordered,
            total_pages=len(rows),
            raw_files=[RawFileSummary.model_validate(item) for item in raw_items],
        )

    async def get_page(self, session: AsyncSession, *, path: str) -> WikiPageDetailResponse:
        cfg = await self._settings.get_runtime_config(session)
        vault = VaultManager(cfg.vault_path)
        norm, is_raw, is_special, raw_text = await asyncio.to_thread(
            _read_page_from_vault, vault, path
        )
        meta, body = parse_markdown(raw_text)
        backlinks: list[BacklinkItem] = []
        if not is_raw and not is_special:
            rows = await WikiRepository(session).get_backlink_pages(_normalize_target_path(norm))
            backlinks = [
                BacklinkItem(path=r.path, title=r.title, category=r.category, summary=r.summary)
                for r in rows
            ]
        return WikiPageDetailResponse(
            path=norm,
            is_raw=is_raw,
            is_special=is_special,
            meta=meta,
            body=body,
            raw_markdown=raw_text,
            backlinks=backlinks,
        )

    async def update_page(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        payload: UpdateWikiPageRequest,
        vault_lock: asyncio.Lock,
    ) -> UpdateWikiPageResponse:
        norm = payload.path.replace("\\", "/").lstrip("/")
        if norm.startswith("raw/"):
            raise ValidationDomainError("raw/ 原始资料层为只读，禁止修改")

        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
        vault = VaultManager(cfg.vault_path)

        async with vault_lock:
            await vault.ensure_initialized_async()
            if norm == "schema.md":
                await vault.write_text_async("schema.md", payload.content, base="root")
                commit_hash = await vault.git.commit_all_async(
                    payload.commit_message or "edit: update schema.md"
                )
                return UpdateWikiPageResponse(path=norm, commit_hash=commit_hash)

            final_norm = norm if norm.endswith(".md") else f"{norm}.md"
            final_text = _inject_updated_timestamp(payload.content)
            await vault.write_text_async(final_norm, final_text, base="wiki")
            async with session_factory() as session:
                await self.sync_vault_to_db(session, vault, regenerate_index=True)
                await session.commit()
            await asyncio.to_thread(vault.append_log, f"**Manual Edit** `{final_norm}`")
            commit_hash = await vault.git.commit_all_async(
                payload.commit_message or f"edit: manual update {final_norm}"
            )
            return UpdateWikiPageResponse(path=final_norm, commit_hash=commit_hash)

    async def search(
        self, session: AsyncSession, *, query: str, limit: int = 20
    ) -> WikiSearchResponse:
        cleaned = query.strip()
        if not cleaned:
            return WikiSearchResponse(query=query, results=[])
        rows = await WikiRepository(session).search_pages(cleaned, limit=limit)
        hits = [
            WikiSearchHit(
                path=r.path,
                title=r.title,
                category=r.category,
                summary=r.summary,
                snippet=_build_snippet(r.body, r.summary, cleaned),
                updated_at=r.updated_at,
            )
            for r in rows
        ]
        return WikiSearchResponse(query=query, results=hits)

    async def get_graph(self, session: AsyncSession) -> WikiGraphResponse:
        pages, links = await self.list_pages_and_links(session)
        existing = {p.path for p in pages}
        degree: dict[str, int] = defaultdict(int)
        valid_links: list[GraphLink] = []
        for lk in links:
            if lk.source_path in existing and lk.target_path in existing:
                valid_links.append(GraphLink(source=lk.source_path, target=lk.target_path))
                degree[lk.source_path] += 1
                degree[lk.target_path] += 1
        nodes = [
            GraphNode(
                id=p.path,
                path=p.path,
                title=p.title,
                category=p.category,
                summary=p.summary,
                degree=degree[p.path],
            )
            for p in pages
        ]
        return WikiGraphResponse(nodes=nodes, links=valid_links)

    async def reindex(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        vault_lock: asyncio.Lock,
    ) -> ReindexResponse:
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
        vault = VaultManager(cfg.vault_path)
        async with vault_lock:
            await vault.ensure_initialized_async()
            async with session_factory() as session:
                stats = await self.sync_vault_to_db(session, vault, regenerate_index=True)
                await session.commit()
        return ReindexResponse(status="ok", pages=stats["pages"], links=stats["links"])


def _inject_updated_timestamp(raw_content: str) -> str:
    meta, body = parse_markdown(raw_content)
    if not meta:
        return raw_content
    meta["updated_at"] = datetime.now(UTC).astimezone().isoformat(timespec="seconds")
    return render_markdown(meta, body)


def _rrf_fuse_pages(
    keyword_rows: list[WikiPage],
    vector_rows: list[WikiPage],
    *,
    limit: int,
    k: int = 60,
) -> list[WikiPage]:
    scores: dict[str, float] = defaultdict(float)
    by_path: dict[str, WikiPage] = {}
    for rank, page in enumerate(keyword_rows, start=1):
        scores[page.path] += 1.0 / (k + rank)
        by_path[page.path] = page
    for rank, page in enumerate(vector_rows, start=1):
        scores[page.path] += 1.0 / (k + rank)
        by_path[page.path] = page
    ordered_paths = sorted(scores, key=lambda p: scores[p], reverse=True)[:limit]
    return [by_path[p] for p in ordered_paths]
