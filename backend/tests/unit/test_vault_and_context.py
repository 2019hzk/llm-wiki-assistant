from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
import time_machine
from pydantic import BaseModel, Field

from app.agents.harness.context import trim_messages_atomically, truncate_tool_output
from app.agents.harness.tool_registry import RegisteredTool, ToolContext, ToolRegistry
from app.core.database import utcnow
from app.core.exceptions import NotFoundError, ValidationDomainError
from app.core.vault import (
    VaultManager,
    extract_wikilinks,
    parse_markdown,
    render_markdown,
    slugify,
)
from app.modules.settings.schemas import RuntimeConfig
from app.modules.settings.service import mask_api_key
from app.modules.videos.service import parse_tags_input
from app.modules.wiki.service import _inject_updated_timestamp


def test_vault_path_traversal_blocked(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    vault.ensure_initialized()

    for evil_path in (
        "../secret.md",
        "..\\..\\windows\\system.ini",
        "concepts/../../outside.md",
        "raw/../../escape.md",
    ):
        with pytest.raises(ValidationDomainError, match="非法路径穿越"):
            vault.resolve_safe_path(evil_path, base="wiki")

    safe = vault.resolve_safe_path("wiki/concepts/rag.md", base="wiki")
    assert safe == (vault.wiki_dir / "concepts/rag.md").resolve()


def test_markdown_frontmatter_and_wikilinks() -> None:
    meta = {"title": "RAG 检索增强", "category": "concepts", "sources": ["raw/demo.md"]}
    body = (
        "关联 [[concepts/pgvector|向量检索]] 与 [[wiki/topics/llm-wiki.md]] "
        "以及重复 [[concepts/pgvector]]。"
    )
    rendered = render_markdown(meta, body)

    parsed_meta, parsed_body = parse_markdown(rendered)
    assert parsed_meta["title"] == "RAG 检索增强"
    assert parsed_meta["sources"] == ["raw/demo.md"]
    assert "向量检索" in parsed_body

    links = extract_wikilinks(parsed_body)
    assert links == ["concepts/pgvector.md", "topics/llm-wiki.md"]

    # Broken YAML frontmatter should degrade gracefully without crashing
    bad_md = "---\ntitle: [unclosed\n---\n\n正文内容"
    bad_meta, bad_body = parse_markdown(bad_md)
    assert bad_meta == {}
    assert "正文内容" in bad_body


def test_slugify_and_utility_parsers() -> None:
    assert slugify("  Hello, LLM Wiki!! 2026  ") == "hello-llm-wiki-2026"
    assert slugify("知识库架构设计 / RAG") == "知识库架构设计-rag"
    assert slugify("!!!") == "untitled"

    assert mask_api_key("") == ""
    assert mask_api_key("short") == "••••"
    assert mask_api_key("sk-1234567890abcd") == "••••abcd"

    assert parse_tags_input('["AI", " 知识库 "]') == ["AI", "知识库"]
    assert parse_tags_input("RAG，向量检索, Agent") == ["RAG", "向量检索", "Agent"]


def test_time_machine_frozen_utc_timestamps() -> None:
    frozen = datetime(2026, 6, 15, 8, 30, 0, tzinfo=UTC)
    with time_machine.travel(frozen, tick=False):
        now = utcnow()
        assert now == frozen
        updated_md = _inject_updated_timestamp("---\ntitle: Test\n---\n\nHello\n")
        meta, _ = parse_markdown(updated_md)
        assert "2026-06-15" in str(meta["updated_at"])


def _sample_runtime_config() -> RuntimeConfig:
    return RuntimeConfig(
        vault_path=".",
        media_path=".",
        llm_base_url="https://stub.llm.local/v1",
        llm_api_key="sk-stub",
        llm_plan_model="deepseek-chat",
        llm_compile_model="deepseek-chat",
        llm_router_model="deepseek-chat",
        embedding_base_url="",
        embedding_api_key="",
        embedding_model="",
        asr_provider="dashscope",
        asr_api_key="",
        asr_base_url="",
        asr_model="paraformer-realtime-v2",
        sky_title="完美世界",
        sky_theme="auto",
    )


def test_context_truncation_and_atomic_trimming() -> None:
    short = truncate_tool_output("abc", max_chars=10)
    assert short == "abc"
    long_text = "A" * 500 + "B" * 500
    truncated = truncate_tool_output(long_text, max_chars=120)
    assert "已截断" in truncated
    assert truncated.startswith("A")
    assert truncated.endswith("B")

    # Conversation where assistant tool_call + tool result exceeds the 4000-char min budget
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": "SYS"},
        {"role": "user", "content": "Q1 " + ("x" * 2500)},
        {
            "role": "assistant",
            "content": "",
            "tool_calls": [
                {
                    "id": "c1",
                    "type": "function",
                    "function": {"name": "s", "arguments": "{}"},
                }
            ],
        },
        {"role": "tool", "tool_call_id": "c1", "name": "s", "content": "R1 " + ("y" * 2500)},
        {"role": "assistant", "content": "A1 " + ("z" * 1000)},
        {"role": "user", "content": "Q2"},
    ]
    trimmed = trim_messages_atomically(messages, max_chars=4200)
    assert trimmed[0]["role"] == "system"
    # Never leave an orphan tool message without its preceding assistant tool_calls
    for idx, msg in enumerate(trimmed):
        if msg["role"] == "tool":
            assert idx > 0 and trimmed[idx - 1]["role"] == "assistant"
            assert trimmed[idx - 1].get("tool_calls")


async def test_tool_registry_dual_exception_self_healing() -> None:
    class LookupArgs(BaseModel):
        path: str = Field(min_length=3)

    async def _lookup(args: LookupArgs, ctx: ToolContext) -> str:
        if args.path == "missing.md":
            raise NotFoundError("页面 missing.md 不存在")
        return f"OK:{args.path}"

    registry = ToolRegistry(
        [
            RegisteredTool(
                name="lookup_page",
                description="读取页面",
                args_model=LookupArgs,
                handler=_lookup,
            )
        ]
    )
    ctx = ToolContext(
        session_factory=None,  # type: ignore[arg-type]
        cfg=_sample_runtime_config(),
    )

    # 1. Invalid JSON / Pydantic ValidationError -> self-heal error message
    res_val = await registry.execute_call(
        call_id="call_val", func_name="lookup_page", raw_args_json='{"path":"a"}', ctx=ctx
    )
    assert res_val["role"] == "tool"
    assert res_val["tool_call_id"] == "call_val"
    assert res_val["content"].startswith("[TOOL_INVALID_ARGS]")

    # 2. DomainError -> self-heal error message
    res_dom = await registry.execute_call(
        call_id="call_dom", func_name="lookup_page", raw_args_json='{"path":"missing.md"}', ctx=ctx
    )
    assert res_dom["content"].startswith("[TOOL_REJECTED:NOT_FOUND]")
    assert "missing.md" in res_dom["content"]

    # 3. Unknown tool -> paired error tool message
    res_unknown = await registry.execute_call(
        call_id="call_unk", func_name="nonexistent", raw_args_json="{}", ctx=ctx
    )
    assert res_unknown["content"].startswith("[TOOL_REJECTED:UNKNOWN_TOOL]")

    # 4. Valid call
    res_ok = await registry.execute_call(
        call_id="call_ok",
        func_name="lookup_page",
        raw_args_json='{"path":"concepts/rag.md"}',
        ctx=ctx,
    )
    assert res_ok["content"] == "OK:concepts/rag.md"
