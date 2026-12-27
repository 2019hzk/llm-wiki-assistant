import asyncio
import os
import subprocess
from datetime import datetime
from pathlib import Path

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import PROJECT_ROOT
from app.core.exceptions import ExternalServiceError, NotFoundError, ValidationDomainError
from app.modules.settings.service import SettingsService
from app.modules.videos.media_ops import get_ffmpeg_bin
from app.modules.videos.service import VideoService
from app.modules.voice.schemas import (
    CustomBgmResponse,
    VoiceOption,
    WelcomeCue,
    WelcomeGuideResponse,
    WelcomePeriod,
)
from app.modules.wiki.service import WikiService

DEFAULT_VOICE_ID = "longxiaocheng_v2"
WELCOME_GREETING = "荒 · 完美世界"
WELCOME_SCRIPT = "荒，欢迎来到完美世界。"
STATIC_WELCOME_AUDIO_URL = "/audio/welcome-huang.mp3"
STATIC_WELCOME_AUDIO_FILE = (
    PROJECT_ROOT / "frontend" / "public" / "audio" / "welcome-huang.mp3"
)
ALLOWED_BGM_EXTS = frozenset({".mp3", ".wav", ".ogg", ".m4a", ".mp4", ".mov", ".webm", ".mkv"})
MAX_BGM_BYTES = 50 * 1024 * 1024

CURATED_VOICES: tuple[VoiceOption, ...] = (
    VoiceOption(id="longxiaocheng_v2", label="龙小诚", style="深邃磁性 · 低音炮感"),
)

_PERIOD_SUBTITLES: dict[WelcomePeriod, str] = {
    "morning": "晨光破晓 · 独断万古 · 星图已为你启幕",
    "afternoon": "云海翻涌 · 执掌乾坤 · 万象归于此间",
    "evening": "长空落霞 · 剑断岁月 · 此刻正是破局之时",
    "night": "星河浩瀚 · 帝临九天 · 步入你的思维殿堂",
}


def resolve_local_period(now: datetime | None = None) -> WelcomePeriod:
    hour = (now or datetime.now()).hour
    if 5 <= hour < 12:
        return "morning"
    if 12 <= hour < 18:
        return "afternoon"
    if 18 <= hour < 22:
        return "evening"
    return "night"


def _normalize_period(raw: str | None) -> WelcomePeriod:
    if not raw:
        return resolve_local_period()
    if raw in _PERIOD_SUBTITLES:
        return raw  # type: ignore[return-value]
    raise ValidationDomainError("不支持的欢迎时段参数")


def build_welcome_cues(period: WelcomePeriod) -> tuple[str, str, list[WelcomeCue], str]:
    subtitle = _PERIOD_SUBTITLES[period]
    cue = WelcomeCue(
        id="opening",
        target_href="",
        text=WELCOME_SCRIPT,
        start_sec=0.0,
        end_sec=2.0,
    )
    return WELCOME_GREETING, subtitle, [cue], WELCOME_SCRIPT


def _find_custom_bgm_file(media_path: str) -> Path | None:
    bgm_dir = Path(media_path).resolve() / "bgm"
    for name in ("welcome.mp3", "welcome.wav", "welcome.ogg"):
        candidate = bgm_dir / name
        if candidate.is_file() and candidate.stat().st_size > 1024:
            return candidate
    return None


def _clear_existing_bgm_files(bgm_dir: Path) -> None:
    if not bgm_dir.is_dir():
        return
    for name in ("welcome.mp3", "welcome.wav", "welcome.ogg"):
        (bgm_dir / name).unlink(missing_ok=True)


def _transcode_to_mp3(src_path: Path, dst_path: Path) -> None:
    res = subprocess.run(
        [
            get_ffmpeg_bin(),
            "-y",
            "-i",
            str(src_path),
            "-vn",
            "-t",
            "30",
            "-ac",
            "2",
            "-ar",
            "44100",
            "-b:a",
            "192k",
            str(dst_path),
        ],
        capture_output=True,
        check=False,
    )
    if res.returncode != 0 or not dst_path.is_file() or dst_path.stat().st_size <= 1024:
        raise ExternalServiceError("音频转码失败，请上传有效的音频或视频文件")


def _persist_custom_bgm_sync(*, media_path: str, ext: str, raw_bytes: bytes) -> Path:
    bgm_dir = Path(media_path).resolve() / "bgm"
    bgm_dir.mkdir(parents=True, exist_ok=True)
    _clear_existing_bgm_files(bgm_dir)
    if ext in (".mp3", ".wav", ".ogg"):
        dest = bgm_dir / f"welcome{ext}"
        part = dest.with_suffix(f"{ext}.part")
        part.write_bytes(raw_bytes)
        os.replace(part, dest)
        return dest
    tmp_src = bgm_dir / f"upload_tmp{ext}"
    dest_mp3 = bgm_dir / "welcome.mp3"
    try:
        tmp_src.write_bytes(raw_bytes)
        _transcode_to_mp3(tmp_src, dest_mp3)
        return dest_mp3
    finally:
        tmp_src.unlink(missing_ok=True)


class VoiceGuideService:
    """Domain service owning the static local welcome voice and optional custom BGM."""

    def __init__(
        self,
        settings_service: SettingsService | None = None,
        wiki_service: WikiService | None = None,
        video_service: VideoService | None = None,
    ) -> None:
        self._settings = settings_service or SettingsService()
        self._wiki = wiki_service or WikiService(self._settings)
        self._videos = video_service or VideoService(self._settings)

    async def get_welcome_guide(
        self,
        session: AsyncSession,
        *,
        period_override: str | None = None,
    ) -> WelcomeGuideResponse:
        cfg = await self._settings.get_runtime_config(session)
        wiki_count = await self._wiki.count_pages(session)
        video_count = await self._videos.count_videos(session)
        period = _normalize_period(period_override)
        voice = CURATED_VOICES[0]
        greeting, subtitle, cues, script_text = build_welcome_cues(period)
        custom_bgm = await asyncio.to_thread(_find_custom_bgm_file, cfg.media_path)
        bgm_url = (
            f"/api/v1/voice/welcome/bgm?v={int(custom_bgm.stat().st_mtime)}"
            if custom_bgm
            else None
        )
        return WelcomeGuideResponse(
            greeting=greeting,
            subtitle=subtitle,
            period=period,
            script_text=script_text,
            cues=cues,
            voice_id=voice.id,
            voice_label=voice.label,
            voice_guide_enabled=cfg.voice_guide_enabled,
            bgm_enabled=cfg.bgm_enabled,
            bgm_url=bgm_url,
            audio_url=STATIC_WELCOME_AUDIO_URL,
            voices=list(CURATED_VOICES),
            wiki_page_count=wiki_count,
            video_count=video_count,
        )

    async def resolve_welcome_audio_file(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        period: str | None = None,
    ) -> Path:
        _normalize_period(period)
        if await asyncio.to_thread(STATIC_WELCOME_AUDIO_FILE.is_file):
            return STATIC_WELCOME_AUDIO_FILE
        raise NotFoundError("本地欢迎语音文件缺失")

    async def resolve_custom_bgm_file(
        self, session_factory: async_sessionmaker[AsyncSession]
    ) -> Path:
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
        found = await asyncio.to_thread(_find_custom_bgm_file, cfg.media_path)
        if found is None:
            raise NotFoundError("未放置自定义欢迎背景音乐")
        return found

    async def save_custom_bgm(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        filename: str,
        raw_bytes: bytes,
    ) -> CustomBgmResponse:
        ext = Path(filename or "welcome.mp3").suffix.lower()
        if ext not in ALLOWED_BGM_EXTS:
            raise ValidationDomainError("不支持的文件格式，请上传常见音频或视频文件")
        if len(raw_bytes) <= 1024 or len(raw_bytes) > MAX_BGM_BYTES:
            raise ValidationDomainError("配乐文件大小需在 1 千字节至 50 兆之间")
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
        saved = await asyncio.to_thread(
            _persist_custom_bgm_sync,
            media_path=cfg.media_path,
            ext=ext,
            raw_bytes=raw_bytes,
        )
        return CustomBgmResponse(
            has_custom_bgm=True,
            bgm_url=f"/api/v1/voice/welcome/bgm?v={int(saved.stat().st_mtime)}",
        )

    async def delete_custom_bgm(
        self, session_factory: async_sessionmaker[AsyncSession]
    ) -> CustomBgmResponse:
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
        bgm_dir = Path(cfg.media_path).resolve() / "bgm"
        await asyncio.to_thread(_clear_existing_bgm_files, bgm_dir)
        return CustomBgmResponse(has_custom_bgm=False, bgm_url=None)
