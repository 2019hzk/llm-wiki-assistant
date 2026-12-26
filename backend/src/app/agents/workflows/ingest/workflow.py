import asyncio
import json
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agents.shared.llm_client import LLMClient, ModelTier, TokenUsageSummary
from app.agents.workflows.ingest.prompts import COMPILE_SYSTEM_PROMPT, PLAN_SYSTEM_PROMPT
from app.agents.workflows.ingest.schemas import (
    CompiledWikiPage,
    IngestPlan,
    IngestPlanAction,
)
from app.core.database import utcnow
from app.core.exceptions import ExternalServiceError, NotFoundError, ValidationDomainError
from app.core.vault import VaultManager, parse_markdown, render_markdown
from app.modules.capture.repository import CaptureRepository
from app.modules.settings.schemas import RuntimeConfig
from app.modules.settings.service import SettingsService
from app.modules.wiki.service import WikiService

logger = structlog.get_logger(__name__)
MAX_CONCURRENT_COMPILES = 3


@dataclass(slots=True)
class CompiledPageArtifact:
    rel_path: str
    full_markdown: str
    embed_text: str


def _normalize_wiki_path(path: str, category: str) -> str:
    norm = path.strip().replace("\\", "/").lstrip("/")
    if norm.startswith("wiki/"):
        norm = norm[5:]
    if "/" not in norm:
        cat = category if category in ("concepts", "topics", "entities") else "concepts"
        norm = f"{cat}/{norm}"
    return norm if norm.endswith(".md") else f"{norm}.md"


def _read_vault_context(vault: VaultManager, raw_path: str) -> tuple[str, str, str]:
    raw_content = vault.read_text(raw_path, base="root")
    index_content = (
        vault.index_file.read_text(encoding="utf-8") if vault.index_file.exists() else ""
    )
    schema_content = (
        vault.schema_file.read_text(encoding="utf-8") if vault.schema_file.exists() else ""
    )
    return raw_content, index_content, schema_content


def _read_existing_page(vault: VaultManager, rel_path: str) -> tuple[dict[str, Any], str]:
    try:
        return parse_markdown(vault.read_text(rel_path, base="wiki"))
    except NotFoundError:
        return {}, ""


def _build_compiled_artifact(
    *,
    rel_path: str,
    action: IngestPlanAction,
    raw_path: str,
    existing_meta: dict[str, Any],
    compiled: CompiledWikiPage,
) -> CompiledPageArtifact:
    sources = list(existing_meta.get("sources") or [])
    if raw_path not in sources:
        sources.append(raw_path)
    meta = {
        "title": compiled.title or action.title,
        "category": action.category,
        "summary": compiled.summary.strip(),
        "aliases": compiled.aliases or list(existing_meta.get("aliases") or []),
        "updated_at": datetime.now(UTC).astimezone().isoformat(timespec="seconds"),
        "sources": sources,
    }
    full_md = render_markdown(meta, compiled.body.strip() + "\n")
    embed_text = f"{meta['title']}\n{meta['summary']}\n{compiled.body[:1200]}"
    return CompiledPageArtifact(rel_path=rel_path, full_markdown=full_md, embed_text=embed_text)


class IngestWorkflow:
    """Two-stage structured ingest pipeline with bounded TaskGroup concurrency."""

    def __init__(
        self,
        *,
        settings_service: SettingsService | None = None,
        wiki_service: WikiService | None = None,
        llm_client: LLMClient | None = None,
    ) -> None:
        self._settings = settings_service or SettingsService()
        self._wiki = wiki_service or WikiService(self._settings)
        self._llm = llm_client or LLMClient()

    async def execute(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        job_id: str,
        vault_lock: asyncio.Lock,
    ) -> None:
        raw_path: str | None = None
        cfg: RuntimeConfig | None = None
        try:
            raw_path, cfg = await self._start_planning(session_factory, job_id=job_id)
            if raw_path is None or cfg is None:
                return
            await self._run_pipeline(
                session_factory,
                job_id=job_id,
                raw_path=raw_path,
                cfg=cfg,
                vault_lock=vault_lock,
            )
        except Exception as exc:
            logger.exception("ingest_workflow_failed", job_id=job_id)
            await self._mark_failed(
                session_factory,
                job_id=job_id,
                raw_path=raw_path,
                vault_path=cfg.vault_path if cfg else None,
                error=str(exc),
                vault_lock=vault_lock,
            )

    async def _start_planning(
        self, session_factory: async_sessionmaker[AsyncSession], *, job_id: str
    ) -> tuple[str | None, RuntimeConfig | None]:
        async with session_factory() as session:
            job = await CaptureRepository(session).get(job_id)
            if job is None:
                return None, None
            cfg = await self._settings.get_runtime_config(session)
            if not cfg.llm_api_key:
                raise ValidationDomainError(
                    "尚未配置 LLM API Key，请先在「设置」页面填写模型配置。"
                )
            job.status = "planning"
            job.stage_detail = "Stage 1: 结构化规划更新方案"
            job.error_message = None
            await session.commit()
            return job.raw_path, cfg

    async def _run_pipeline(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        job_id: str,
        raw_path: str,
        cfg: RuntimeConfig,
        vault_lock: asyncio.Lock,
    ) -> None:
        vault = VaultManager(cfg.vault_path)
        async with vault_lock:
            await vault.ensure_initialized_async()
            await asyncio.to_thread(vault.update_raw_status, raw_path, "processing")
        raw_content, index_content, schema_content = await asyncio.to_thread(
            _read_vault_context, vault, raw_path
        )
        total_usage = TokenUsageSummary()
        plan, plan_usage = await self._plan_stage(
            cfg=cfg,
            raw_path=raw_path,
            raw_content=raw_content,
            index_content=index_content,
            schema_content=schema_content,
        )
        total_usage.merge(plan_usage)
        await self._mark_compiling(session_factory, job_id=job_id, plan=plan)

        artifacts, failed_notes = await self._compile_pages_concurrently(
            cfg=cfg,
            vault=vault,
            actions=plan.actions[:6],
            raw_path=raw_path,
            raw_content=raw_content,
            index_content=index_content,
            total_usage=total_usage,
        )
        if not artifacts:
            raise ExternalServiceError(f"Stage 2 所有页面编译均失败: {'; '.join(failed_notes)}")

        embeddings = await self._compute_embeddings(cfg=cfg, artifacts=artifacts)
        await self._commit_artifacts(
            session_factory,
            vault=vault,
            job_id=job_id,
            raw_path=raw_path,
            plan_summary=plan.summary,
            artifacts=artifacts,
            embeddings=embeddings,
            failed_notes=failed_notes,
            total_usage=total_usage,
            vault_lock=vault_lock,
        )

    async def _plan_stage(
        self,
        *,
        cfg: RuntimeConfig,
        raw_path: str,
        raw_content: str,
        index_content: str,
        schema_content: str,
    ) -> tuple[IngestPlan, TokenUsageSummary]:
        prompt = (
            f"## 知识库规范 (schema.md)\n{schema_content}\n\n"
            f"## 当前目录 (wiki/index.md)\n{index_content}\n\n"
            f"## 新采集原始资料 ({raw_path})\n{raw_content[:24000]}"
        )
        return await self._llm.generate_structured(
            cfg,
            tier=ModelTier.DEEP_PLANNER,
            messages=[
                {"role": "system", "content": PLAN_SYSTEM_PROMPT},
                {"role": "user", "content": prompt},
            ],
            response_schema=IngestPlan,
            temperature=0.2,
        )

    async def _mark_compiling(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        job_id: str,
        plan: IngestPlan,
    ) -> None:
        async with session_factory() as session:
            job = await CaptureRepository(session).get(job_id)
            if job is not None:
                job.plan_json = plan.model_dump()
                job.status = "compiling"
                job.stage_detail = f"Stage 2: 并发编译 {len(plan.actions)} 篇页面"
                await session.commit()

    async def _compile_pages_concurrently(
        self,
        *,
        cfg: RuntimeConfig,
        vault: VaultManager,
        actions: list[IngestPlanAction],
        raw_path: str,
        raw_content: str,
        index_content: str,
        total_usage: TokenUsageSummary,
    ) -> tuple[list[CompiledPageArtifact], list[str]]:
        semaphore = asyncio.Semaphore(MAX_CONCURRENT_COMPILES)
        artifacts: list[CompiledPageArtifact] = []
        failed_notes: list[str] = []

        async def _compile_one(action: IngestPlanAction) -> None:
            rel_path = _normalize_wiki_path(action.path, action.category)
            async with semaphore:
                try:
                    artifact, usage = await self._compile_single_page(
                        cfg=cfg,
                        vault=vault,
                        action=action,
                        rel_path=rel_path,
                        raw_path=raw_path,
                        raw_content=raw_content,
                        index_content=index_content,
                    )
                    total_usage.merge(usage)
                    artifacts.append(artifact)
                except Exception as exc:
                    logger.warning("ingest_single_page_failed", path=rel_path, error=str(exc))
                    failed_notes.append(f"{rel_path}: {exc}")

        async with asyncio.TaskGroup() as group:
            for action in actions:
                group.create_task(_compile_one(action))
        return artifacts, failed_notes

    async def _compile_single_page(
        self,
        *,
        cfg: RuntimeConfig,
        vault: VaultManager,
        action: IngestPlanAction,
        rel_path: str,
        raw_path: str,
        raw_content: str,
        index_content: str,
    ) -> tuple[CompiledPageArtifact, TokenUsageSummary]:
        existing_meta, existing_body = await asyncio.to_thread(_read_existing_page, vault, rel_path)
        prompt = (
            f"## 目标页面路径\n{rel_path}\n\n"
            f"## 本次更新计划\n{json.dumps(action.model_dump(), ensure_ascii=False, indent=2)}\n\n"
            f"## 当前目录参考 (wiki/index.md)\n{index_content}\n\n"
            f"## 目标页面现有内容\n{existing_body or '(新建页面，当前无旧内容)'}\n\n"
            f"## 新原始资料路径与正文 ({raw_path})\n{raw_content[:24000]}"
        )
        compiled, usage = await self._llm.generate_structured(
            cfg,
            tier=ModelTier.TOOL_WORKER,
            messages=[
                {"role": "system", "content": COMPILE_SYSTEM_PROMPT},
                {"role": "user", "content": prompt},
            ],
            response_schema=CompiledWikiPage,
            temperature=0.3,
        )
        artifact = _build_compiled_artifact(
            rel_path=rel_path,
            action=action,
            raw_path=raw_path,
            existing_meta=existing_meta,
            compiled=compiled,
        )
        return artifact, usage

    async def _compute_embeddings(
        self,
        *,
        cfg: RuntimeConfig,
        artifacts: list[CompiledPageArtifact],
    ) -> dict[str, list[float]]:
        vectors = await self._llm.create_embeddings(
            cfg, texts=[item.embed_text for item in artifacts]
        )
        if not vectors or len(vectors) != len(artifacts):
            return {}
        return {item.rel_path: vec for item, vec in zip(artifacts, vectors, strict=True)}

    async def _commit_artifacts(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        vault: VaultManager,
        job_id: str,
        raw_path: str,
        plan_summary: str,
        artifacts: list[CompiledPageArtifact],
        embeddings: dict[str, list[float]],
        failed_notes: list[str],
        total_usage: TokenUsageSummary,
        vault_lock: asyncio.Lock,
    ) -> None:
        touched_pages = [item.rel_path for item in artifacts]
        async with vault_lock:
            for item in artifacts:
                await vault.write_text_async(item.rel_path, item.full_markdown, base="wiki")
            await asyncio.to_thread(vault.update_raw_status, raw_path, "ingested")
            async with session_factory() as session:
                await self._wiki.sync_vault_to_db(
                    session, vault, regenerate_index=True, embeddings_by_path=embeddings
                )
                await session.commit()
            pages_str = ", ".join(f"`{p}`" for p in touched_pages)
            await asyncio.to_thread(
                vault.append_log, f"**Ingest** `{raw_path}` → 更新 {pages_str}（{plan_summary}）"
            )
            commit_hash = await vault.git.commit_all_async(f"ingest: {plan_summary}")

        stage_detail = (
            f"部分完成（跳过 {len(failed_notes)} 页）" if failed_notes else "编译完成"
        )
        async with session_factory() as session:
            job = await CaptureRepository(session).get(job_id)
            if job is not None:
                job.status = "done"
                job.stage_detail = stage_detail
                job.touched_pages = touched_pages
                job.commit_hash = commit_hash
                job.token_usage_json = total_usage.to_dict()
                job.error_message = "; ".join(failed_notes) if failed_notes else None
                job.finished_at = utcnow()
                await session.commit()

    async def _mark_failed(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        job_id: str,
        raw_path: str | None,
        vault_path: str | None,
        error: str,
        vault_lock: asyncio.Lock,
    ) -> None:
        async with session_factory() as session:
            job = await CaptureRepository(session).get(job_id)
            if job is not None:
                job.status = "failed"
                job.stage_detail = "编译失败"
                job.error_message = error
                job.finished_at = utcnow()
                raw_path = raw_path or job.raw_path
                await session.commit()
        if raw_path and vault_path:
            async with vault_lock:
                await asyncio.to_thread(
                    VaultManager(vault_path).update_raw_status, raw_path, "failed"
                )
