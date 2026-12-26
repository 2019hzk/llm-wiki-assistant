import asyncio
from collections import defaultdict
from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agents.workflows.lint.workflow import LintWorkflow
from app.core.exceptions import NotFoundError
from app.core.vault import VaultManager, parse_markdown
from app.modules.lint.models import LintReport
from app.modules.lint.repository import LintRepository
from app.modules.lint.schemas import (
    BrokenLinkIssue,
    LintAiFinding,
    LintPageIssue,
    LintReportHistoryItem,
    LintReportResponse,
)
from app.modules.settings.schemas import RuntimeConfig
from app.modules.settings.service import SettingsService
from app.modules.wiki.service import WikiService


def _scan_structural_issues(
    vault: VaultManager,
    pages: list[dict[str, str]],
    links: list[tuple[str, str]],
) -> tuple[list[LintPageIssue], list[BrokenLinkIssue], list[LintPageIssue]]:
    existing = {p["path"] for p in pages}
    outgoing: dict[str, set[str]] = defaultdict(set)
    incoming: dict[str, set[str]] = defaultdict(set)
    broken_links: list[BrokenLinkIssue] = []

    for src, dst in links:
        outgoing[src].add(dst)
        if dst in existing:
            incoming[dst].add(src)
        else:
            broken_links.append(BrokenLinkIssue(source=src, missing_target=dst))

    orphans: list[LintPageIssue] = []
    ungrounded: list[LintPageIssue] = []
    for page in pages:
        path = page["path"]
        if not outgoing[path] and not incoming[path]:
            orphans.append(LintPageIssue(path=path, title=page["title"], category=page["category"]))
        if _is_ungrounded_page(vault, path):
            ungrounded.append(
                LintPageIssue(path=path, title=page["title"], category=page["category"])
            )
    return orphans, broken_links, ungrounded


def _is_ungrounded_page(vault: VaultManager, rel_path: str) -> bool:
    try:
        meta, _ = parse_markdown(vault.read_text(rel_path, base="wiki"))
    except NotFoundError:
        return False
    sources = meta.get("sources")
    return not sources or (isinstance(sources, list) and len(sources) == 0)


class LintService:
    """Service running structural + structured-AI lint and persisting into lint_reports."""

    def __init__(
        self,
        settings_service: SettingsService | None = None,
        wiki_service: WikiService | None = None,
        lint_workflow: LintWorkflow | None = None,
    ) -> None:
        self._settings = settings_service or SettingsService()
        self._wiki = wiki_service or WikiService(self._settings)
        self._workflow = lint_workflow or LintWorkflow()

    async def run_lint(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        use_ai: bool,
        persist: bool = True,
    ) -> LintReportResponse:
        cfg, page_dicts, link_pairs = await self._load_snapshot(session_factory)
        vault = VaultManager(cfg.vault_path)
        await vault.ensure_initialized_async()

        orphans, broken, ungrounded = await asyncio.to_thread(
            _scan_structural_issues, vault, page_dicts, link_pairs
        )
        ai_findings, ai_note = (
            await self._workflow.analyze_pages(cfg=cfg, pages=page_dicts)
            if use_ai
            else ([], None)
        )
        report = self._build_report(
            total_pages=len(page_dicts),
            total_links=len(link_pairs),
            orphans=orphans,
            broken=broken,
            ungrounded=ungrounded,
            ai_findings=ai_findings,
            ai_note=ai_note,
        )
        if persist:
            await self._persist_report(session_factory, report=report, used_ai=use_ai)
        return report

    async def get_latest_lint(
        self, session_factory: async_sessionmaker[AsyncSession]
    ) -> LintReportResponse:
        async with session_factory() as session:
            row = await LintRepository(session).get_latest()
        if row is not None and isinstance(row.report_json, dict):
            return LintReportResponse.model_validate(row.report_json)
        return await self.run_lint(session_factory, use_ai=False, persist=False)

    async def list_history(
        self, session: AsyncSession, *, limit: int = 20
    ) -> list[LintReportHistoryItem]:
        rows = await LintRepository(session).list_recent(limit=limit)
        return [
            LintReportHistoryItem(
                id=row.id,
                checked_at=str(row.report_json.get("checked_at") or row.created_at.isoformat()),
                total_pages=row.total_pages,
                total_links=row.total_links,
                health_score=row.health_score,
                used_ai=row.used_ai,
            )
            for row in rows
        ]

    async def _load_snapshot(
        self, session_factory: async_sessionmaker[AsyncSession]
    ) -> tuple[RuntimeConfig, list[dict[str, str]], list[tuple[str, str]]]:
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
            pages, links = await self._wiki.list_pages_and_links(session)
            page_dicts = [
                {
                    "path": p.path,
                    "title": p.title,
                    "category": p.category,
                    "summary": p.summary,
                    "body": p.body.replace("\n", " "),
                }
                for p in pages
            ]
            link_pairs = [(lk.source_path, lk.target_path) for lk in links]
        return cfg, page_dicts, link_pairs

    def _build_report(
        self,
        *,
        total_pages: int,
        total_links: int,
        orphans: list[LintPageIssue],
        broken: list[BrokenLinkIssue],
        ungrounded: list[LintPageIssue],
        ai_findings: list[LintAiFinding],
        ai_note: str | None,
    ) -> LintReportResponse:
        penalty = len(broken) * 6 + len(orphans) * 4 + len(ungrounded) * 5 + len(ai_findings) * 7
        score = max(10, 100 - penalty) if total_pages else 100
        return LintReportResponse(
            checked_at=datetime.now(UTC).astimezone().isoformat(timespec="seconds"),
            total_pages=total_pages,
            total_links=total_links,
            health_score=score,
            orphan_pages=orphans,
            broken_links=broken,
            ungrounded_pages=ungrounded,
            ai_findings=ai_findings,
            ai_note=ai_note,
        )

    async def _persist_report(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        report: LintReportResponse,
        used_ai: bool,
    ) -> None:
        record = LintReport(
            total_pages=report.total_pages,
            total_links=report.total_links,
            health_score=report.health_score,
            used_ai=used_ai,
            report_json=report.model_dump(),
        )
        async with session_factory() as session:
            await LintRepository(session).add(record)
            await session.commit()
