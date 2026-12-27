from typing import Literal

from pydantic import BaseModel

from app import __version__

SkyThemeMode = Literal["auto", "day", "dusk", "night"]
AsrProviderMode = Literal["dashscope", "openai_compat"]
ConnectionKind = Literal["llm", "asr"]
StorageKind = Literal["vault", "videos"]


class ConnectionResult(BaseModel):
    ok: bool
    message: str


class DirectoryUsage(BaseModel):
    size_bytes: int | None
    free_bytes: int | None
    total_bytes: int | None


class StorageUsage(BaseModel):
    vault: DirectoryUsage
    videos: DirectoryUsage


class RuntimeConfig(BaseModel):
    """Resolved internal runtime configuration (never returned directly over HTTP)."""

    vault_path: str
    media_path: str
    video_save_dir: str = ""
    llm_base_url: str
    llm_api_key: str
    llm_plan_model: str
    llm_compile_model: str
    llm_router_model: str
    embedding_base_url: str
    embedding_api_key: str
    embedding_model: str
    asr_provider: AsrProviderMode
    asr_api_key: str
    asr_base_url: str
    asr_model: str
    tts_model: str = "cosyvoice-v2"
    tts_voice: str = "longxiaocheng_v2"
    voice_guide_enabled: bool = True
    bgm_enabled: bool = True
    sky_title: str
    sky_theme: SkyThemeMode


class SettingsResponse(BaseModel):
    """Public settings payload with masked credentials."""

    version: str = __version__
    vault_path: str
    video_save_dir: str
    llm_base_url: str
    llm_api_key_masked: str
    has_api_key: bool
    llm_plan_model: str
    llm_compile_model: str
    asr_provider: AsrProviderMode
    asr_api_key_masked: str
    has_asr_key: bool
    asr_base_url: str
    asr_model: str
    tts_model: str
    tts_voice: str
    voice_guide_enabled: bool
    bgm_enabled: bool
    sky_title: str
    sky_theme: SkyThemeMode


class SettingsUpdateRequest(BaseModel):
    vault_path: str | None = None
    media_path: str | None = None
    video_save_dir: str | None = None
    llm_base_url: str | None = None
    llm_api_key: str | None = None
    llm_plan_model: str | None = None
    llm_compile_model: str | None = None
    asr_provider: AsrProviderMode | None = None
    asr_api_key: str | None = None
    asr_base_url: str | None = None
    asr_model: str | None = None
    tts_model: str | None = None
    tts_voice: str | None = None
    voice_guide_enabled: bool | None = None
    bgm_enabled: bool | None = None
    sky_title: str | None = None
    sky_theme: SkyThemeMode | None = None
