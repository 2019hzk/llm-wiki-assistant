import mimetypes

from fastapi import APIRouter, File, Query, UploadFile
from fastapi.responses import FileResponse

from app.api.deps import DbSession, SessionFactory
from app.modules.voice.schemas import CustomBgmResponse, WelcomeGuideResponse
from app.modules.voice.service import VoiceGuideService

router = APIRouter(tags=["voice"])
_service = VoiceGuideService()


@router.get("/voice/welcome", response_model=WelcomeGuideResponse)
async def get_welcome_guide(
    session: DbSession,
    period: str | None = Query(default=None),
) -> WelcomeGuideResponse:
    return await _service.get_welcome_guide(session, period_override=period)


@router.get("/voice/welcome/audio")
async def get_welcome_audio(
    session_factory: SessionFactory,
    period: str | None = Query(default=None),
) -> FileResponse:
    audio_path = await _service.resolve_welcome_audio_file(session_factory, period=period)
    return FileResponse(
        audio_path,
        media_type="audio/mpeg",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.get("/voice/welcome/bgm")
async def get_welcome_bgm(session_factory: SessionFactory) -> FileResponse:
    bgm_path = await _service.resolve_custom_bgm_file(session_factory)
    media_type = mimetypes.guess_type(str(bgm_path))[0] or "audio/mpeg"
    return FileResponse(
        bgm_path,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.post("/voice/welcome/bgm", response_model=CustomBgmResponse)
async def upload_custom_bgm(
    session_factory: SessionFactory,
    file: UploadFile = File(...),
) -> CustomBgmResponse:
    raw = await file.read()
    return await _service.save_custom_bgm(
        session_factory,
        filename=file.filename or "welcome.mp3",
        raw_bytes=raw,
    )


@router.delete("/voice/welcome/bgm", response_model=CustomBgmResponse)
async def delete_custom_bgm(session_factory: SessionFactory) -> CustomBgmResponse:
    return await _service.delete_custom_bgm(session_factory)
