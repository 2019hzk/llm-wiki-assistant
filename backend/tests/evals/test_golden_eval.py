"""Golden trajectory & DB-state evaluation dataset (10 cases).

Skipped during default zero-token CI (`pytest -m "not llm_eval"`).
Run explicitly against a live LLM Gateway when prompts, tools, or routing models change:
    uv run pytest -m "llm_eval"
"""

import asyncio
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import get_settings
from app.modules.capture.models import IngestJob
from app.modules.capture.schemas import CaptureNoteRequest
from app.modules.capture.service import CaptureService
from app.modules.conversations.models import Message
from app.modules.conversations.schemas import AskRequest
from app.modules.conversations.service import ConversationService
from app.modules.wiki.models import WikiPage
from app.modules.wiki.schemas import UpdateWikiPageRequest
from app.modules.wiki.service import WikiService

SEED_PAGES: tuple[tuple[str, str], ...] = (
    (
        "concepts/short-transactions.md",
        "---\ntitle: 异步短事务\ncategory: concepts\nsummary: 严禁持库等待外部网络\n"
        "sources:\n  - raw/arch.md\n---\n\n"
        "后端数据库操作必须遵循短事务原则：先查库释放连接，再调用大模型或外部接口，"
        "详见 [[entities/asyncpg|asyncpg]]。\n",
    ),
    (
        "entities/asyncpg.md",
        "---\ntitle: asyncpg\ncategory: entities\nsummary: 高性能 PostgreSQL 异步驱动\n"
        "sources:\n  - raw/arch.md\n---\n\n"
        "与 SQLAlchemy 2.0 配合支持连接池与 [[concepts/pgvector-hybrid|pgvector 混合检索]]。\n",
    ),
    (
        "concepts/pgvector-hybrid.md",
        "---\ntitle: pgvector 混合检索\ncategory: concepts\nsummary: 全文与向量 RRF 融合\n"
        "sources:\n  - raw/search.md\n---\n\n"
        "通过 RRF 融合关键词检索与余弦向量检索，无 Embedding 配置时自动降级全文检索。\n",
    ),
)

ASK_GOLDEN_CASES: list[tuple[str, str, set[str], set[str]]] = [
    (
        "qa_01_index_overview",
        "知识库里目前沉淀了哪些核心概念和实体页面？",
        {"read_wiki_index", "search_wiki"},
        set(),
    ),
    (
        "qa_02_short_tx_principle",
        "后端数据库事务应该遵循什么原则，为什么不能持库等待大模型？",
        {"search_wiki", "read_wiki_page", "read_wiki_index"},
        {"concepts/short-transactions.md"},
    ),
    (
        "qa_03_pgvector_fallback",
        "如果没有配置 Embedding 模型，知识库检索会怎样处理？",
        {"search_wiki", "read_wiki_page"},
        {"concepts/pgvector-hybrid.md"},
    ),
    (
        "qa_04_backlink_trace",
        "有哪些页面引用了 entities/asyncpg.md？",
        {"get_page_backlinks", "read_wiki_page", "search_wiki"},
        {"entities/asyncpg.md"},
    ),
    (
        "qa_05_multi_hop_synthesis",
        "请结合 asyncpg 与短事务说明本系统的数据库访问架构。",
        {"search_wiki", "read_wiki_page"},
        {"concepts/short-transactions.md", "entities/asyncpg.md"},
    ),
    (
        "qa_06_ungrounded_topic_honesty",
        "知识库里有记录 Kubernetes Ingress 的配置规范吗？如果没有请如实告知。",
        {"search_wiki", "read_wiki_index"},
        set(),
    ),
]

INGEST_GOLDEN_CASES: list[tuple[str, str, str]] = [
    (
        "ingest_07_new_concept",
        "SSE 断连取消规范",
        (
            "POST SSE 流式接口必须设置 X-Accel-Buffering: no，"
            "并在监听到客户端断连后写入 cancelled 状态。"
        ),
    ),
    (
        "ingest_08_incremental_update",
        "asyncpg 连接池调优补充",
        "在 SQLAlchemy 异步引擎中建议开启 pool_pre_ping=True 并限制 pool_size=5 防止连接风暴。",
    ),
    (
        "ingest_09_wikilink_synthesis",
        "RRF 混合检索与短事务协同",
        "问答 Agent 执行 pgvector 混合检索时应使用短事务查库，再将证据交给大模型生成回答。",
    ),
    (
        "ingest_10_source_grounding",
        "结构化输出强制工具降级",
        (
            "遇到不支持 strict JSON 的国产网关时，先降级为强制单工具参数提取，"
            "再将 ValidationError 回喂重试。"
        ),
    ),
]


def _require_live_llm_key() -> None:
    get_settings.cache_clear()
    settings = get_settings()
    key = settings.llm_api_key.get_secret_value()
    if not key or key.startswith("sk-test"):
        pytest.skip("未配置真实 LLM_API_KEY，跳过真实模型黄金集评估")


async def _seed_eval_vault(
    session_factory: async_sessionmaker[AsyncSession],
    vault_lock: asyncio.Lock,
) -> None:
    wiki_svc = WikiService()
    for path, content in SEED_PAGES:
        await wiki_svc.update_page(
            session_factory,
            payload=UpdateWikiPageRequest(path=path, content=content),
            vault_lock=vault_lock,
        )


@pytest.mark.llm_eval
@pytest.mark.parametrize(
    ("case_id", "question", "allowed_tools", "expected_citations"),
    ASK_GOLDEN_CASES,
    ids=[c[0] for c in ASK_GOLDEN_CASES],
)
async def test_golden_ask_trajectory(
    case_id: str,
    question: str,
    allowed_tools: set[str],
    expected_citations: set[str],
    concurrent_session_factory: async_sessionmaker[AsyncSession],
    isolated_env: tuple[Path, Path, asyncio.Lock],
) -> None:
    _require_live_llm_key()
    _, _, vault_lock = isolated_env
    await _seed_eval_vault(concurrent_session_factory, vault_lock)

    conv_svc = ConversationService()
    async with concurrent_session_factory() as session:
        conv = await conv_svc.create_conversation(session, title=case_id)

    cfg, clean_q, history, conv_id = await conv_svc.prepare_ask_turn(
        concurrent_session_factory,
        payload=AskRequest(question=question, conversation_id=conv.id),
    )

    tools_called: list[str] = []
    done_event: dict[str, Any] | None = None

    async def _never_disconnect() -> bool:
        return False

    async for ev in conv_svc.stream_ask_events(
        session_factory=concurrent_session_factory,
        cfg=cfg,
        question=clean_q,
        history_turns=history,
        conversation_id=conv_id,
        is_disconnected=_never_disconnect,
    ):
        if ev.type == "tool.start":
            tools_called.append(str(ev.data.get("tool", "")))
        elif ev.type == "run.done":
            done_event = ev.data

    assert done_event is not None, f"{case_id} 未收到 run.done"
    assert set(tools_called) & allowed_tools, f"{case_id} 工具轨迹异常: {tools_called}"
    if expected_citations:
        cited = {str(c.get("path", "")) for c in done_event.get("citations", [])}
        assert cited & expected_citations, f"{case_id} 缺少预期引用 {expected_citations}: {cited}"

    async with concurrent_session_factory() as session:
        msgs = (
            await session.scalars(
                select(Message).where(
                    Message.conversation_id == conv.id, Message.role == "assistant"
                )
            )
        ).all()
        assert len(msgs) == 1 and msgs[0].status == "completed" and msgs[0].content.strip()


@pytest.mark.llm_eval
@pytest.mark.parametrize(
    ("case_id", "title", "content"),
    INGEST_GOLDEN_CASES,
    ids=[c[0] for c in INGEST_GOLDEN_CASES],
)
async def test_golden_ingest_db_state(
    case_id: str,
    title: str,
    content: str,
    concurrent_session_factory: async_sessionmaker[AsyncSession],
    isolated_env: tuple[Path, Path, asyncio.Lock],
) -> None:
    _require_live_llm_key()
    _, _, vault_lock = isolated_env
    await _seed_eval_vault(concurrent_session_factory, vault_lock)

    capture_svc = CaptureService()
    job_res = await capture_svc.capture_note(
        concurrent_session_factory,
        payload=CaptureNoteRequest(title=title, content=content),
        vault_lock=vault_lock,
    )
    await capture_svc.run_ingest(
        concurrent_session_factory, job_id=job_res.id, vault_lock=vault_lock
    )

    async with concurrent_session_factory() as session:
        job = await session.get(IngestJob, job_res.id)
        assert job is not None, case_id
        assert job.status == "done", f"{case_id} 失败: {job.error_message}"
        assert job.touched_pages, f"{case_id} 未产出页面"
        assert job.commit_hash is not None
        pages = (await session.scalars(select(WikiPage))).all()
        assert any(p.path in job.touched_pages for p in pages)
