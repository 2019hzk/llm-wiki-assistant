from typing import Literal

from pydantic import BaseModel

SkyThemeMode = Literal["auto", "day", "dusk", "night"]
AsrProviderMode = Literal["dashscope", "openai_compat"]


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
    sky_title: str
    sky_theme: SkyThemeMode


class SettingsResponse(BaseModel):
    """Public settings payload with masked credentials."""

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
    sky_title: str | None = None
    sky_theme: SkyThemeMode | None = None
