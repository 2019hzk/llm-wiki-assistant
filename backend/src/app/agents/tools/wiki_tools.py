import asyncio
import json

from pydantic import BaseModel, Field

from app.agents.harness.tool_registry import RegisteredTool, ToolContext, ToolRegistry
from app.agents.shared.llm_client import LLMClient
from app.core.vault import VaultManager, parse_markdown
from app.modules.wiki.service import WikiService


class ReadIndexArgs(BaseModel):
    max_chars: int = Field(default=5000, ge=500, le=12000, description="最多返回的目录字符数")


class SearchWikiArgs(BaseModel):
    query: str = Field(..., min_length=1, description="检索关键词或自然语言查询")
    limit: int = Field(default=6, ge=1, le=12, description="返回的相关页面数量上限")


class ReadWikiPageArgs(BaseModel):
    path: str = Field(..., min_length=1, description="Wiki 页面相对路径，如 concepts/llm-wiki.md")


class GetBacklinksArgs(BaseModel):
    path: str = Field(..., min_length=1, description="目标 Wiki 页面相对路径")


async def _handle_read_index(args: ReadIndexArgs, ctx: ToolContext) -> str:
    vault = VaultManager(ctx.cfg.vault_path)
    exists = await asyncio.to_thread(vault.index_file.exists)
    if not exists:
        return "（当前知识库尚未生成 index.md 目录）"
    text = await asyncio.to_thread(vault.index_file.read_text, "utf-8")
    return text[: args.max_chars]


async def _handle_search_wiki(args: SearchWikiArgs, ctx: ToolContext) -> str:
    vectors = await LLMClient().create_embeddings(ctx.cfg, texts=[args.query])
    query_vec = vectors[0] if vectors else None

    async with ctx.session_factory() as session:
        hits = await WikiService().hybrid_search(
            session, query=args.query, query_embedding=query_vec, limit=args.limit
        )

    if not hits:
        return f"未检索到与「{args.query}」直接匹配的 Wiki 页面。"

    payload = []
    for hit in hits:
        ctx.record_citation(
            path=hit.path, title=hit.title, category=hit.category, summary=hit.summary
        )
        payload.append(
            {
                "path": hit.path,
                "title": hit.title,
                "category": hit.category,
                "summary": hit.summary,
                "snippet": hit.snippet,
            }
        )
    return json.dumps(payload, ensure_ascii=False, indent=2)


async def _handle_read_wiki_page(args: ReadWikiPageArgs, ctx: ToolContext) -> str:
    vault = VaultManager(ctx.cfg.vault_path)
    norm = args.path.strip().replace("\\", "/").lstrip("/")
    if norm.startswith("wiki/"):
        norm = norm[5:]
    if not norm.endswith(".md"):
        norm = f"{norm}.md"

    raw_text = await vault.read_text_async(norm, base="wiki")
    meta, body = parse_markdown(raw_text)
    title = str(meta.get("title") or norm)
    category = str(meta.get("category") or (norm.split("/")[0] if "/" in norm else "general"))
    summary = str(meta.get("summary") or "")
    ctx.record_citation(path=norm, title=title, category=category, summary=summary)
    return f"# {title} ({norm})\n\n{body[:4800]}"


async def _handle_get_backlinks(args: GetBacklinksArgs, ctx: ToolContext) -> str:
    async with ctx.session_factory() as session:
        items = await WikiService().get_backlinks_for_path(session, path=args.path)
    if not items:
        return f"页面 `{args.path}` 暂无反向引用。"
    payload = [item.model_dump() for item in items]
    return json.dumps(payload, ensure_ascii=False, indent=2)


def build_wiki_read_registry() -> ToolRegistry:
    """Build strictly read-only tool registry (4 tools) for Wiki Q&A assistant."""
    return ToolRegistry(
        [
            RegisteredTool(
                name="read_wiki_index",
                description=(
                    "读取知识库全库目录 wiki/index.md，了解所有已沉淀页面的分类、路径与一句话摘要。"
                ),
                args_model=ReadIndexArgs,
                handler=_handle_read_index,
            ),
            RegisteredTool(
                name="search_wiki",
                description="按关键词与语义混合检索知识库页面，返回最相关页面路径、摘要与命中片段。",
                args_model=SearchWikiArgs,
                handler=_handle_search_wiki,
            ),
            RegisteredTool(
                name="read_wiki_page",
                description="读取指定 Wiki 页面的完整正文内容，以获取准确事实与来源引用。",
                args_model=ReadWikiPageArgs,
                handler=_handle_read_wiki_page,
            ),
            RegisteredTool(
                name="get_page_backlinks",
                description="查询引用了指定 Wiki 页面的所有反向链接页面，用于跨页综合分析。",
                args_model=GetBacklinksArgs,
                handler=_handle_get_backlinks,
            ),
        ]
    )
