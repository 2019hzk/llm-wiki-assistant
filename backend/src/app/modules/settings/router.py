from fastapi import APIRouter

from app.api.deps import DbSession, SessionFactory, VaultWriteLock
from app.modules.settings.schemas import (
    ConnectionKind,
    ConnectionResult,
    SettingsResponse,
    SettingsUpdateRequest,
    StorageKind,
    StorageUsage,
)
from app.modules.settings.service import SettingsService

router = APIRouter(tags=["settings"])
_service = SettingsService()


@router.get("/settings", response_model=SettingsResponse)
async def read_settings(session: DbSession) -> SettingsResponse:
    return await _service.get_public_settings(session)


@router.post("/settings/test/{kind}", response_model=ConnectionResult)
async def test_connection(
    kind: ConnectionKind, session_factory: SessionFactory
) -> ConnectionResult:
    return await _service.test_connection(session_factory, kind)


@router.get("/settings/storage", response_model=StorageUsage)
async def storage_usage(session_factory: SessionFactory) -> StorageUsage:
    return await _service.storage_usage(session_factory)


@router.post("/settings/open/{kind}", status_code=204)
async def open_folder(kind: StorageKind, session_factory: SessionFactory) -> None:
    await _service.open_folder(session_factory, kind)


@router.put("/settings", response_model=SettingsResponse)
async def write_settings(
    req: SettingsUpdateRequest,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> SettingsResponse:
    return await _service.update_settings(
        session_factory,
        payload=req,
        vault_lock=vault_lock,
    )
