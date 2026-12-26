import asyncio
import json
from collections.abc import AsyncIterator, Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import httpx
from openai import BadRequestError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agents.shared.llm_client import LLMClient, ModelTier
from app.agents.workflows.ingest.schemas import CompiledWikiPage, IngestPlan, IngestPlanAction
from app.agents.workflows.lint.schemas import LintAiResult
from app.core.vault import parse_markdown
from app.modules.capture.models import IngestJob
from app.modules.capture.schemas import CaptureNoteRequest
from app.modules.capture.service import CaptureService
from app.modules.conversations.models import Message
from app.modules.conversations.schemas import AskRequest
from app.modules.conversations.service import ConversationService
from app.modules.lint.schemas import LintAiFinding
from app.modules.lint.service import LintService
from app.modules.settings.schemas import RuntimeConfig
from app.modules.wiki.schemas import UpdateWikiPageRequest
from app.modules.wiki.service import WikiService


def _usage(prompt: int = 10, completion: int = 20) -> Any:
    return SimpleNamespace(
        prompt_tokens=prompt,
        completion_tokens=completion,
        total_tokens=prompt + completion,
    )


def _parsed_response(model_obj: Any) -> Any:
    return SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(parsed=model_obj))],
        usage=_usage(15, 25),
    )


def _tool_json_response(arguments_json: str) -> Any:
    tool_call = SimpleNamespace(
        id="call_struct_1",
        function=SimpleNamespace(name="forced_tool", arguments=arguments_json),
    )
    return SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content="", tool_calls=[tool_call]))],
        usage=_usage(12, 18),
    )


def _make_bad_request_error() -> BadRequestError:
    req = httpx.Request("POST", "https://stub.llm.local/v1/chat/completions")
    resp: Any = httpx.Response(
        400, request=req, json={"error": {"message": "strict not supported"}}
    )
    return BadRequestError("strict schema unsupported", response=resp, body=None)


async def _chunk_stream(chunks: list[Any]) -> AsyncIterator[Any]:
    for chunk in chunks:
        await asyncio.sleep(0)
        yield chunk


def _text_chunk(delta: str, *, include_usage: bool = False) -> Any:
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=delta, tool_calls=None))],
        usage=_usage(30, 40) if include_usage else None,
    )


def _tool_call_chunk(index: int, call_id: str, name: str, arguments: str) -> Any:
    tc_delta = SimpleNamespace(
        index=index,
        id=call_id,
        function=SimpleNamespace(name=name, arguments=arguments),
    )
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=None, tool_calls=[tc_delta]))],
        usage=None,
    )


def _parse_sse_lines(raw_text: str) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for block in raw_text.split("\n\n"):
        data_lines = [line[5:].strip() for line in block.splitlines() if line.startswith("data:")]
        if data_lines:
            events.append(json.loads("\n".join(data_lines)))
    return events


async def test_structured_output_fallback_and_validation_self_heal(
    patch_openai_client: Callable[..., Any],
) -> None:
    """Native parse fails -> falls back to forced tool -> heals malformed JSON on retry."""
    attempts = {"create": 0}

    def _parse_fail(**kwargs: Any) -> Any:
        raise _make_bad_request_error()

    def _create_heal(**kwargs: Any) -> Any:
        attempts["create"] += 1
        if attempts["create"] == 1:
            # Missing required `actions` field -> triggers Pydantic ValidationError feedback
            return _tool_json_response(json.dumps({"summary": "残缺计划"}))
        # Second attempt sees validation feedback and returns valid IngestPlan
        assert any("校验失败" in str(m.get("content", "")) for m in kwargs["messages"])
        valid = IngestPlan(
            summary="自愈成功的编译计划",
            actions=[
                IngestPlanAction(
                    op="create",
                    path="concepts/self-heal.md",
                    title="结构化自愈",
                    category="concepts",
                    reason="补充自愈机制",
                )
            ],
        )
        return _tool_json_response(valid.model_dump_json())

    stub = patch_openai_client(parse_handler=_parse_fail, create_handler=_create_heal)
    cfg = RuntimeConfig(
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

    plan, usage = await LLMClient().generate_structured(
        cfg,
        tier=ModelTier.DEEP_PLANNER,
        messages=[{"role": "user", "content": "规划入库"}],
        response_schema=IngestPlan,
        max_retries=2,
    )

    assert plan.summary == "自愈成功的编译计划"
    assert len(plan.actions) == 1
    assert len(stub.parse_calls) == 1
    assert attempts["create"] == 2
    assert usage.total_tokens == 60


async def test_ingest_workflow_concurrent_compile_with_partial_fault_isolation(
    concurrent_session_factory: async_sessionmaker[AsyncSession],
    isolated_env: tuple[Path, Path, asyncio.Lock],
    patch_openai_client: Callable[..., Any],
) -> None:
    vault_dir, _, vault_lock = isolated_env
    capture_svc = CaptureService()
    job_res = await capture_svc.capture_note(
        concurrent_session_factory,
        payload=CaptureNoteRequest(
            title="并发编译资料",
            content="第一部分介绍异步短事务；第二部分模拟故障隔离。",
        ),
        vault_lock=vault_lock,
    )

    def _parse_handler(**kwargs: Any) -> Any:
        schema = kwargs["response_format"]
        if schema is IngestPlan:
            return _parsed_response(
                IngestPlan(
                    summary="并发编译两篇页面",
                    actions=[
                        IngestPlanAction(
                            op="create",
                            path="concepts/short-tx.md",
                            title="异步短事务",
                            category="concepts",
                            reason="沉淀核心规范",
                        ),
                        IngestPlanAction(
                            op="create",
                            path="concepts/broken-page.md",
                            title="故障隔离测试页",
                            category="concepts",
                            reason="测试单页失败隔离",
                        ),
                    ],
                )
            )
        prompt_text = str(kwargs["messages"][-1]["content"])
        if "concepts/broken-page.md" in prompt_text:
            raise RuntimeError("simulated single page model crash")
        return _parsed_response(
            CompiledWikiPage(
                title="异步短事务",
                summary="短事务查库释放连接后再调模型",
                aliases=["ShortTx"],
                body="# 异步短事务\n\n核心原则：严禁持库等待大模型。\n",
            )
        )

    patch_openai_client(parse_handler=_parse_handler)
    await capture_svc.run_ingest(
        concurrent_session_factory, job_id=job_res.id, vault_lock=vault_lock
    )

    async with concurrent_session_factory() as session:
        job = await session.get(IngestJob, job_res.id)
        assert job is not None
        assert job.status == "done"
        assert job.touched_pages == ["concepts/short-tx.md"]
        assert job.commit_hash is not None
        assert job.error_message and "concepts/broken-page.md" in job.error_message
        assert job.token_usage_json and job.token_usage_json["total_tokens"] > 0

    # Compiled page exists with source grounding and raw status updated to ingested
    compiled_file = vault_dir / "wiki" / "concepts" / "short-tx.md"
    assert compiled_file.exists()
    meta, body = parse_markdown(compiled_file.read_text(encoding="utf-8"))
    assert job_res.raw_path in meta["sources"]
    assert "严禁持库等待大模型" in body

    raw_meta, _ = parse_markdown((vault_dir / job_res.raw_path).read_text(encoding="utf-8"))
    assert raw_meta["status"] == "ingested"


async def test_lint_ai_structured_workflow_persists_findings(
    concurrent_session_factory: async_sessionmaker[AsyncSession],
    isolated_env: tuple[Path, Path, asyncio.Lock],
    patch_openai_client: Callable[..., Any],
) -> None:
    _, _, vault_lock = isolated_env
    wiki_svc = WikiService()
    await wiki_svc.update_page(
        concurrent_session_factory,
        payload=UpdateWikiPageRequest(
            path="concepts/a.md",
            content=(
                "---\ntitle: 概念A\ncategory: concepts\nsummary: 摘要A\n"
                "sources:\n  - raw/a.md\n---\n\n内容A\n"
            ),
        ),
        vault_lock=vault_lock,
    )
    await wiki_svc.update_page(
        concurrent_session_factory,
        payload=UpdateWikiPageRequest(
            path="concepts/b.md",
            content=(
                "---\ntitle: 概念B\ncategory: concepts\nsummary: 摘要B\n"
                "sources:\n  - raw/b.md\n---\n\n内容B\n"
            ),
        ),
        vault_lock=vault_lock,
    )

    def _parse_lint(**kwargs: Any) -> Any:
        return _parsed_response(
            LintAiResult(
                ai_findings=[
                    LintAiFinding(
                        type="gap",
                        severity="medium",
                        title="缺少对比页面",
                        detail="建议补充概念A与相关概念的对比综述",
                        pages=["concepts/a.md"],
                    )
                ]
            )
        )

    patch_openai_client(parse_handler=_parse_lint)
    report = await LintService().run_lint(concurrent_session_factory, use_ai=True, persist=True)
    assert len(report.ai_findings) == 1
    assert report.ai_findings[0].title == "缺少对比页面"

    async with concurrent_session_factory() as session:
        history = await LintService().list_history(session)
        assert len(history) == 1
        assert history[0].used_ai is True


async def test_ask_stream_sse_headers_tool_trajectory_and_persistence(
    api_client: httpx.AsyncClient,
    concurrent_session_factory: async_sessionmaker[AsyncSession],
    isolated_env: tuple[Path, Path, asyncio.Lock],
    patch_openai_client: Callable[..., Any],
) -> None:
    _, _, vault_lock = isolated_env
    await WikiService().update_page(
        concurrent_session_factory,
        payload=UpdateWikiPageRequest(
            path="concepts/pgvector.md",
            content=(
                "---\ntitle: pgvector 混合检索\ncategory: concepts\n"
                "summary: RRF 融合全文与向量检索\nsources:\n  - raw/pgv.md\n---\n\n"
                "INTERNAL_RAW_SENTINEL_DO_NOT_LEAK\n采用 RRF 融合关键词与余弦向量检索。\n"
            ),
        ),
        vault_lock=vault_lock,
    )

    conv_resp = await api_client.post("/api/v1/conversations", json={"title": "新对话"})
    assert conv_resp.status_code == 200
    conv_id = conv_resp.json()["id"]

    turn_counter = {"n": 0}

    def _stream_handler(**kwargs: Any) -> Any:
        turn_counter["n"] += 1
        if turn_counter["n"] == 1:
            # Turn 1: parallel TaskGroup tool calls (search_wiki + read_wiki_page)
            return _chunk_stream(
                [
                    _tool_call_chunk(0, "call_s1", "search_wiki", '{"query": "pgvector"}'),
                    _tool_call_chunk(
                        1, "call_r1", "read_wiki_page", '{"path": "concepts/pgvector.md"}'
                    ),
                ]
            )
        # Turn 2: verify tool results fed back, then stream clean answer tokens
        tool_msgs = [m for m in kwargs["messages"] if m.get("role") == "tool"]
        assert len(tool_msgs) == 2
        return _chunk_stream(
            [
                _text_chunk("系统采用 "),
                _text_chunk(
                    "RRF 混合检索 [[concepts/pgvector|pgvector 混合检索]]。",
                    include_usage=True,
                ),
            ]
        )

    patch_openai_client(create_handler=_stream_handler)

    async with api_client.stream(
        "POST",
        "/api/v1/ask/stream",
        json={"question": "混合检索是如何实现的？", "conversation_id": conv_id},
    ) as resp:
        assert resp.status_code == 200
        assert resp.headers.get("x-accel-buffering") == "no"
        assert "no-cache" in (resp.headers.get("cache-control") or "")
        raw_body = (await resp.aread()).decode("utf-8")

    events = _parse_sse_lines(raw_body)
    event_types = [e["type"] for e in events]
    assert "agent.step" in event_types
    assert event_types.count("tool.start") == 2
    assert event_types.count("tool.end") == 2
    assert event_types[-1] == "run.done"

    delta_text = "".join(e["data"]["delta"] for e in events if e["type"] == "text.delta")
    assert "RRF 混合检索" in delta_text
    assert "INTERNAL_RAW_SENTINEL_DO_NOT_LEAK" not in delta_text

    done_payload = events[-1]["data"]
    assert any(c["path"] == "concepts/pgvector.md" for c in done_payload["citations"])
    assert done_payload["token_usage"]["total_tokens"] == 70

    # Verify DB persistence of user + completed assistant messages
    async with concurrent_session_factory() as session:
        msgs = (
            await session.scalars(
                select(Message)
                .where(Message.conversation_id == UUID(conv_id))
                .order_by(Message.created_at.asc())
            )
        ).all()
        assert len(msgs) == 2
        assert msgs[0].role == "user" and msgs[0].status == "completed"
        assert msgs[1].role == "assistant" and msgs[1].status == "completed"
        assert "RRF 混合检索" in msgs[1].content
        assert any(c["path"] == "concepts/pgvector.md" for c in (msgs[1].citations_json or []))


async def test_ask_stream_client_disconnect_marks_message_cancelled(
    concurrent_session_factory: async_sessionmaker[AsyncSession],
    isolated_env: tuple[Path, Path, asyncio.Lock],
    patch_openai_client: Callable[..., Any],
) -> None:
    conv_svc = ConversationService()
    async with concurrent_session_factory() as session:
        conv = await conv_svc.create_conversation(session, title="断连测试")

    def _slow_stream(**kwargs: Any) -> Any:
        return _chunk_stream(
            [
                _text_chunk("第一段输出"),
                _text_chunk("第二段不应输出"),
                _text_chunk("第三段不应输出"),
            ]
        )

    patch_openai_client(create_handler=_slow_stream)

    cfg, question, history, conv_id = await conv_svc.prepare_ask_turn(
        concurrent_session_factory,
        payload=AskRequest(question="测试中途断连", conversation_id=conv.id),
    )

    checks = {"count": 0}

    async def _disconnect_after_first_chunk() -> bool:
        checks["count"] += 1
        # Step check (1) -> False, chunk 1 check (2) -> False, chunk 2 check (3) -> True!
        return checks["count"] >= 3

    collected: list[str] = []
    async for ev in conv_svc.stream_ask_events(
        session_factory=concurrent_session_factory,
        cfg=cfg,
        question=question,
        history_turns=history,
        conversation_id=conv_id,
        is_disconnected=_disconnect_after_first_chunk,
    ):
        collected.append(ev.type)

    assert "text.delta" in collected
    assert "run.cancelled" in collected
    assert "run.done" not in collected

    async with concurrent_session_factory() as session:
        msgs = (
            await session.scalars(
                select(Message)
                .where(Message.conversation_id == conv.id, Message.role == "assistant")
            )
        ).all()
        assert len(msgs) == 1
        assert msgs[0].status == "cancelled"
