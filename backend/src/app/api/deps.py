import asyncio
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.modules.auth.schemas import AuthUserResponse
from app.modules.auth.service import SESSION_COOKIE_NAME, AuthService

_auth_service = AuthService()


def get_session_factory(request: Request) -> async_sessionmaker[AsyncSession]:
    return request.app.state.session_factory


async def get_db_session(
    factory: Annotated[async_sessionmaker[AsyncSession], Depends(get_session_factory)],
) -> AsyncIterator[AsyncSession]:
    async with factory() as session:
        yield session


def get_vault_write_lock(request: Request) -> asyncio.Lock:
    return request.app.state.vault_write_lock


def require_authenticated_user(request: Request) -> AuthUserResponse:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        auth_header = request.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
    return _auth_service.verify_token(token)


SessionFactory = Annotated[async_sessionmaker[AsyncSession], Depends(get_session_factory)]
DbSession = Annotated[AsyncSession, Depends(get_db_session)]
VaultWriteLock = Annotated[asyncio.Lock, Depends(get_vault_write_lock)]
CurrentUser = Annotated[AuthUserResponse, Depends(require_authenticated_user)]
