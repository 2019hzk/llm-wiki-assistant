import asyncio

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.vault import VaultManager
from app.modules.history.schemas import (
    CommitDiffResponse,
    CommitFileChangeItem,
    CommitSummary,
    RevertCommitResponse,
)
from app.modules.settings.service import SettingsService
from app.modules.wiki.service import WikiService


class HistoryService:
    """Service managing vault Git history inspection and serialized rollback."""

    def __init__(
        self,
        settings_service: SettingsService | None = None,
        wiki_service: WikiService | None = None,
    ) -> None:
        self._settings = settings_service or SettingsService()
        self._wiki = wiki_service or WikiService(self._settings)

    async def _resolve_vault(
        self, session_factory: async_sessionmaker[AsyncSession]
    ) -> VaultManager:
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
        return VaultManager(cfg.vault_path)

    async def list_commits(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        limit: int = 40,
    ) -> list[CommitSummary]:
        vault = await self._resolve_vault(session_factory)
        await vault.ensure_initialized_async()
        commits = await vault.git.list_commits_async(limit=limit)
        return [
            CommitSummary(
                hash=c.hash,
                short_hash=c.short_hash,
                message=c.message,
                author=c.author,
                date=c.date,
                files_changed=c.files_changed,
            )
            for c in commits
        ]

    async def get_commit_diff(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        commit_hash: str,
    ) -> CommitDiffResponse:
        vault = await self._resolve_vault(session_factory)
        detail = await vault.git.get_commit_diff_async(commit_hash)
        return CommitDiffResponse(
            hash=detail.hash,
            short_hash=detail.short_hash,
            message=detail.message,
            author=detail.author,
            date=detail.date,
            files=[CommitFileChangeItem(status=f.status, path=f.path) for f in detail.files],
            diff=detail.diff,
        )

    async def revert_commit(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        commit_hash: str,
        vault_lock: asyncio.Lock,
    ) -> RevertCommitResponse:
        vault = await self._resolve_vault(session_factory)
        async with vault_lock:
            new_hash = await vault.git.revert_commit_async(commit_hash)
            async with session_factory() as session:
                await self._wiki.sync_vault_to_db(session, vault, regenerate_index=True)
                await session.commit()
            await asyncio.to_thread(vault.append_log, f"**Revert** 回滚提交 `{commit_hash[:8]}`")
            await vault.git.commit_all_async(
                f"chore: update index/log after revert {commit_hash[:8]}"
            )
        return RevertCommitResponse(status="reverted", revert_commit=new_hash)
