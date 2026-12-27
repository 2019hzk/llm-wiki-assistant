import asyncio
from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import get_settings
from app.core.exceptions import ValidationDomainError
from app.core.vault import VaultManager
from app.modules.settings.repository import SettingsRepository
from app.modules.settings.schemas import (
    RuntimeConfig,
    SettingsResponse,
    SettingsUpdateRequest,
)

RUNTIME_SETTINGS_KEY = "runtime_config"
ALLOWED_UPDATE_KEYS = frozenset(
    {
        "vault_path",
        "media_path",
        "video_save_dir",
        "llm_base_url",
        "llm_api_key",
        "llm_plan_model",
        "llm_compile_model",
        "asr_provider",
        "asr_api_key",
        "asr_base_url",
        "asr_model",
        "tts_model",
        "tts_voice",
        "voice_guide_enabled",
        "bgm_enabled",
        "sky_title",
        "sky_theme",
    }
)


def mask_api_key(api_key: str) -> str:
    if not api_key:
        return ""
    if len(api_key) <= 8:
        return "••••"
    return f"••••{api_key[-4:]}"


def _build_env_defaults() -> dict[str, Any]:
    env = get_settings()
    llm_key = env.llm_api_key.get_secret_value()
    asr_key = env.asr_api_key.get_secret_value() or llm_key
    asr_provider = (
        env.asr_provider
        if env.asr_provider in ("dashscope", "openai_compat")
        else "dashscope"
    )
    media_dir = env.resolve_path(env.media_path)
    return {
        "vault_path": env.resolve_path(env.vault_path).as_posix(),
        "media_path": media_dir.as_posix(),
        "video_save_dir": (media_dir / "originals").as_posix(),
        "llm_base_url": env.llm_base_url,
        "llm_api_key": llm_key,
        "llm_plan_model": env.llm_planner_model,
        "llm_compile_model": env.llm_worker_model,
        "llm_router_model": env.llm_router_model,
        "embedding_base_url": env.embedding_base_url,
        "embedding_api_key": env.embedding_api_key.get_secret_value(),
        "embedding_model": env.embedding_model,
        "asr_provider": asr_provider,
        "asr_api_key": asr_key,
        "asr_base_url": env.asr_base_url or env.llm_base_url,
        "asr_model": env.asr_model,
        "tts_model": "cosyvoice-v2",
        "tts_voice": "longxiaocheng_v2",
        "voice_guide_enabled": True,
        "bgm_enabled": True,
        "sky_title": "完美世界",
        "sky_theme": "auto",
    }


def _normalize_video_save_dir(raw_dir: str) -> str:
    cleaned = raw_dir.strip()
    if not cleaned:
        raise ValidationDomainError("本地原视频保存目录不能为空")
    path = Path(cleaned).expanduser()
    if not path.is_absolute():
        raise ValidationDomainError("请输入完整的本地绝对路径（例如 D:/Videos/短视频库）")
    return path.resolve().as_posix()


def _apply_preference_updates(
    current: dict[str, Any], updates: dict[str, Any]
) -> dict[str, Any]:
    merged = dict(current)
    for key, val in updates.items():
        if key not in ALLOWED_UPDATE_KEYS or val is None:
            continue
        if key in ("llm_api_key", "asr_api_key") and str(val).startswith("••••"):
            continue
        if key == "sky_title" and isinstance(val, str):
            merged[key] = val.strip()[:10] or "完美世界"
            continue
        if key == "video_save_dir" and isinstance(val, str):
            merged[key] = _normalize_video_save_dir(val)
            continue
        merged[key] = val
    return merged


def _to_public_response(cfg: RuntimeConfig) -> SettingsResponse:
    return SettingsResponse(
        vault_path=cfg.vault_path,
        video_save_dir=cfg.video_save_dir,
        llm_base_url=cfg.llm_base_url,
        llm_api_key_masked=mask_api_key(cfg.llm_api_key),
        has_api_key=bool(cfg.llm_api_key),
        llm_plan_model=cfg.llm_plan_model,
        llm_compile_model=cfg.llm_compile_model,
        asr_provider=cfg.asr_provider,
        asr_api_key_masked=mask_api_key(cfg.asr_api_key),
        has_asr_key=bool(cfg.asr_api_key),
        asr_base_url=cfg.asr_base_url,
        asr_model=cfg.asr_model,
        tts_model=cfg.tts_model,
        tts_voice=cfg.tts_voice,
        voice_guide_enabled=cfg.voice_guide_enabled,
        bgm_enabled=cfg.bgm_enabled,
        sky_title=cfg.sky_title,
        sky_theme=cfg.sky_theme,
    )


class SettingsService:
    """Service owning runtime_preferences read/write logic."""

    async def get_runtime_config(self, session: AsyncSession) -> RuntimeConfig:
        base = _build_env_defaults()
        row = await SettingsRepository(session).get_by_key(RUNTIME_SETTINGS_KEY)
        if row and isinstance(row.value_json, dict):
            for key, val in row.value_json.items():
                if key in base and val is not None and val != "":
                    base[key] = val
        return RuntimeConfig.model_validate(base)

    async def get_public_settings(self, session: AsyncSession) -> SettingsResponse:
        cfg = await self.get_runtime_config(session)
        return _to_public_response(cfg)

    async def update_settings(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        payload: SettingsUpdateRequest,
        vault_lock: asyncio.Lock,
    ) -> SettingsResponse:
        async with session_factory() as session:
            current = (await self.get_runtime_config(session)).model_dump()
            updated_dict = _apply_preference_updates(
                current, payload.model_dump(exclude_none=True)
            )
            await SettingsRepository(session).upsert(RUNTIME_SETTINGS_KEY, updated_dict)
            await session.commit()
            updated_cfg = RuntimeConfig.model_validate(updated_dict)

        await asyncio.to_thread(
            Path(updated_cfg.video_save_dir).mkdir, parents=True, exist_ok=True
        )
        async with vault_lock:
            await VaultManager(updated_cfg.vault_path).ensure_initialized_async()
        return _to_public_response(updated_cfg)
