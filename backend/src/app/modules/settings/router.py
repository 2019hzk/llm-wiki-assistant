from fastapi import APIRouter

from app.api.deps import DbSession, SessionFactory, VaultWriteLock
from app.modules.settings.schemas import SettingsResponse, SettingsUpdateRequest
from app.modules.settings.service import SettingsService

router = APIRouter(tags=["settings"])
_service = SettingsService()


@router.get("/settings", response_model=SettingsResponse)
async def read_settings(session: DbSession) -> SettingsResponse:
    return await _service.get_public_settings(session)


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
