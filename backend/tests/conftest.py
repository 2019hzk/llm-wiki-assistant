import asyncio
from collections.abc import AsyncIterator, Callable, Iterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from urllib.parse import quote_plus

import asyncpg
import httpx
import pytest
from alembic import command as alembic_command
from alembic.config import Config as AlembicConfig
from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.agents.shared import llm_client as llm_client_mod
from app.api.deps import get_session_factory, get_vault_write_lock
from app.core.config import get_settings
from app.core.database import Base
from app.core.vault import VaultManager
from app.main import app as fastapi_app
from app.modules.auth.service import SESSION_COOKIE_NAME, AuthService

BACKEND_DIR = Path(__file__).resolve().parents[1]


@pytest.fixture(autouse=True)
def disable_tracing_for_unit_tests(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> None:
    if "llm_eval" not in request.keywords:
        monkeypatch.setenv("LANGSMITH_TRACING", "false")


@pytest.fixture(scope="session")
def test_db_name() -> str:
    settings = get_settings()
    base_name = settings.pg_db
    return base_name if base_name.endswith("_test") else f"{base_name}_test"


@pytest.fixture(scope="session")
def test_db_uri(test_db_name: str) -> str:
    settings = get_settings()
    user = quote_plus(settings.pg_user)
    password = quote_plus(settings.pg_password.get_secret_value())
    uri = f"postgresql+asyncpg://{user}:{password}@{settings.pg_host}:{settings.pg_port}/{test_db_name}"
    assert uri.endswith("_test"), f"测试库名必须以 _test 结尾: {uri}"
    return uri


async def _ensure_pg_test_db_and_extension(test_db_name: str) -> None:
    settings = get_settings()
    admin_conn = await asyncpg.connect(
        host=settings.pg_host,
        port=settings.pg_port,
        user=settings.pg_user,
        password=settings.pg_password.get_secret_value(),
        database="postgres",
    )
    try:
        exists = await admin_conn.fetchval(
            "SELECT 1 FROM pg_database WHERE datname = $1", test_db_name
        )
        if not exists:
            await admin_conn.execute(f'CREATE DATABASE "{test_db_name}"')
    finally:
        await admin_conn.close()

    test_conn = await asyncpg.connect(
        host=settings.pg_host,
        port=settings.pg_port,
        user=settings.pg_user,
        password=settings.pg_password.get_secret_value(),
        database=test_db_name,
    )
    try:
        await test_conn.execute("CREATE EXTENSION IF NOT EXISTS vector")
    finally:
        await test_conn.close()


def _run_alembic_upgrade(test_db_uri: str) -> None:
    cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    cfg.set_main_option("sqlalchemy.url", test_db_uri)
    alembic_command.upgrade(cfg, "head")


@pytest.fixture(scope="session")
async def db_engine(test_db_name: str, test_db_uri: str) -> AsyncIterator[AsyncEngine]:
    """Session-scoped async engine against real PostgreSQL *_test DB with verified migrations."""
    await _ensure_pg_test_db_and_extension(test_db_name)
    await asyncio.to_thread(_run_alembic_upgrade, test_db_uri)

    engine = create_async_engine(
        test_db_uri,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=10,
        echo=False,
    )
    try:
        yield engine
    finally:
        await engine.dispose()


@pytest.fixture
async def db_session(db_engine: AsyncEngine) -> AsyncIterator[AsyncSession]:
    """Serial test fixture: single connection + nested SAVEPOINT rollback."""
    async with db_engine.connect() as conn:
        trans = await conn.begin()
        session = AsyncSession(
            bind=conn,
            expire_on_commit=False,
            autoflush=False,
            join_transaction_mode="create_savepoint",
        )
        try:
            yield session
        finally:
            await session.close()
            await trans.rollback()


async def _truncate_all_tables(engine: AsyncEngine) -> None:
    table_names = ", ".join(f'"{t.name}"' for t in reversed(Base.metadata.sorted_tables))
    if not table_names:
        return
    async with engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE TABLE {table_names} RESTART IDENTITY CASCADE"))


@pytest.fixture
async def concurrent_session_factory(
    db_engine: AsyncEngine,
) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    """Concurrent / TaskGroup / HTTP integration fixture with TRUNCATE teardown."""
    await _truncate_all_tables(db_engine)
    factory = async_sessionmaker(db_engine, expire_on_commit=False, autoflush=False)
    try:
        yield factory
    finally:
        await _truncate_all_tables(db_engine)


@pytest.fixture
def isolated_env(
    request: pytest.FixtureRequest,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    test_db_name: str,
) -> Iterator[tuple[Path, Path, asyncio.Lock]]:
    """Isolate Vault, Media, Settings cache, and DB target so tests never touch real assets."""
    vault_dir = (tmp_path / "vault").resolve()
    media_dir = (tmp_path / "media").resolve()
    media_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setenv("PG_DB", test_db_name)
    monkeypatch.setenv("VAULT_PATH", str(vault_dir))
    monkeypatch.setenv("MEDIA_PATH", str(media_dir))
    if "llm_eval" not in request.keywords:
        monkeypatch.setenv("LLM_API_KEY", "sk-test-deterministic-key")
        monkeypatch.setenv("LLM_BASE_URL", "https://stub.llm.local/v1")
        monkeypatch.setenv("EMBEDDING_MODEL", "")
    get_settings.cache_clear()

    VaultManager(vault_dir).ensure_initialized()
    vault_lock = asyncio.Lock()
    try:
        yield vault_dir, media_dir, vault_lock
    finally:
        get_settings.cache_clear()


@pytest.fixture
async def api_client(
    db_engine: AsyncEngine,
    concurrent_session_factory: async_sessionmaker[AsyncSession],
    isolated_env: tuple[Path, Path, asyncio.Lock],
) -> AsyncIterator[httpx.AsyncClient]:
    """ASGI HTTP test client backed by llm_wiki_test and isolated tmp vault/media."""
    _, _, vault_lock = isolated_env
    fastapi_app.state.db_engine = db_engine
    fastapi_app.state.session_factory = concurrent_session_factory
    fastapi_app.state.vault_write_lock = vault_lock
    fastapi_app.dependency_overrides[get_session_factory] = lambda: concurrent_session_factory
    fastapi_app.dependency_overrides[get_vault_write_lock] = lambda: vault_lock

    auth_token = AuthService().issue_token(
        username=get_settings().auth_username, ttl_seconds=3600
    )
    transport = httpx.ASGITransport(app=fastapi_app)
    try:
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
            cookies={SESSION_COOKIE_NAME: auth_token},
        ) as client:
            yield client
    finally:
        fastapi_app.dependency_overrides.clear()


class StubOpenAIClient:
    """Programmable AsyncOpenAI test double injected via monkeypatch on build_openai_client."""

    def __init__(
        self,
        *,
        parse_handler: Callable[..., Any] | None = None,
        create_handler: Callable[..., Any] | None = None,
    ) -> None:
        self.parse_calls: list[dict[str, Any]] = []
        self.create_calls: list[dict[str, Any]] = []
        self._parse_handler = parse_handler
        self._create_handler = create_handler
        self.chat = SimpleNamespace(
            completions=SimpleNamespace(
                parse=self._parse,
                create=self._create,
            )
        )

    async def _parse(self, **kwargs: Any) -> Any:
        self.parse_calls.append(kwargs)
        if self._parse_handler is None:
            raise ValueError("Stub parse_handler not configured")
        res = self._parse_handler(**kwargs)
        if asyncio.iscoroutine(res):
            return await res
        return res

    async def _create(self, **kwargs: Any) -> Any:
        self.create_calls.append(kwargs)
        if self._create_handler is None:
            raise ValueError("Stub create_handler not configured")
        res = self._create_handler(**kwargs)
        if asyncio.iscoroutine(res):
            return await res
        return res


@pytest.fixture
def patch_openai_client(monkeypatch: pytest.MonkeyPatch) -> Callable[..., StubOpenAIClient]:
    """Non-intrusively replace build_openai_client without modifying src/ signatures."""

    def _apply(
        *,
        parse_handler: Callable[..., Any] | None = None,
        create_handler: Callable[..., Any] | None = None,
    ) -> StubOpenAIClient:
        stub = StubOpenAIClient(parse_handler=parse_handler, create_handler=create_handler)
        monkeypatch.setattr(llm_client_mod, "build_openai_client", lambda cfg, **kw: stub)
        return stub

    return _apply
