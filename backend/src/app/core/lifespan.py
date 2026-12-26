import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from contextlib import AbstractAsyncContextManager, asynccontextmanager

import structlog
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import get_settings
from app.core.database import create_async_db_engine, create_session_factory
from app.core.vault import VaultManager

logger = structlog.get_logger(__name__)

StartupHook = Callable[[async_sessionmaker[AsyncSession]], Awaitable[None]]


def build_app_lifespan(
    *,
    startup_hooks: Sequence[StartupHook] = (),
) -> Callable[[FastAPI], AbstractAsyncContextManager[None]]:
    """Build FastAPI lifespan managing async DB engine, vault write lock, and startup hooks."""

    @asynccontextmanager
    async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
        settings = get_settings()
        engine = create_async_db_engine(
            settings.sqlalchemy_database_uri,
            pool_size=settings.pg_pool_size,
            max_overflow=settings.pg_max_overflow,
            echo=False,
        )
        session_factory = create_session_factory(engine)
        vault_lock = asyncio.Lock()

        app.state.db_engine = engine
        app.state.session_factory = session_factory
        app.state.vault_write_lock = vault_lock

        vault_dir = settings.resolve_path(settings.vault_path)
        async with vault_lock:
            await VaultManager(vault_dir).ensure_initialized_async()

        for hook in startup_hooks:
            try:
                await hook(session_factory)
            except Exception as exc:
                logger.warning("startup_hook_failed", hook=hook.__name__, error=str(exc))

        logger.info("application_started", pg_host=settings.pg_host, pg_db=settings.pg_db)
        try:
            yield
        finally:
            await engine.dispose()
            logger.info("application_stopped")

    return _lifespan


app_lifespan = build_app_lifespan()
