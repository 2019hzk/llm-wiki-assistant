"""Bailian CosyVoice v2 TTS synthesizer with resonant epic tuning and local disk cache."""

import hashlib
import os
from pathlib import Path

from app.core.exceptions import ExternalServiceError, ValidationDomainError

DEFAULT_TTS_MODEL = "cosyvoice-v2"
DEFAULT_SPEECH_RATE = 0.94
DEFAULT_PITCH_RATE = 0.92
DEFAULT_VOLUME = 85


def _cache_file_path(
    *,
    media_root: Path,
    model: str,
    voice: str,
    text: str,
    speech_rate: float,
    pitch_rate: float,
) -> Path:
    seed = f"{model}|{voice}|{speech_rate:.2f}|{pitch_rate:.2f}|{text}"
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:24]
    return media_root.resolve() / "tts" / f"welcome_{digest}.mp3"


def _synthesize_dashscope_mp3(
    *,
    api_key: str,
    model: str,
    voice: str,
    text: str,
    speech_rate: float,
    pitch_rate: float,
) -> bytes:
    import dashscope
    from dashscope.audio.tts_v2 import (  # pyright: ignore[reportMissingImports]
        AudioFormat,
        SpeechSynthesizer,
    )

    dashscope.api_key = api_key
    synthesizer = SpeechSynthesizer(
        model=model or DEFAULT_TTS_MODEL,
        voice=voice,
        format=AudioFormat.MP3_24000HZ_MONO_256KBPS,
        volume=DEFAULT_VOLUME,
        speech_rate=speech_rate,
        pitch_rate=pitch_rate,
    )
    audio = synthesizer.call(text)
    if not isinstance(audio, (bytes, bytearray)) or len(audio) < 512:
        raise ExternalServiceError("百炼语音合成未返回有效音频数据")
    return bytes(audio)


def synthesize_or_load_cached_mp3(
    *,
    media_root: Path,
    api_key: str,
    model: str,
    voice: str,
    text: str,
    speech_rate: float = DEFAULT_SPEECH_RATE,
    pitch_rate: float = DEFAULT_PITCH_RATE,
) -> Path:
    cache_path = _cache_file_path(
        media_root=media_root,
        model=model,
        voice=voice,
        text=text,
        speech_rate=speech_rate,
        pitch_rate=pitch_rate,
    )
    if cache_path.is_file() and cache_path.stat().st_size >= 512:
        return cache_path
    if not api_key.strip():
        raise ValidationDomainError("尚未配置阿里云百炼语音密钥，请在系统设置中填写")
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        audio_bytes = _synthesize_dashscope_mp3(
            api_key=api_key,
            model=model,
            voice=voice,
            text=text,
            speech_rate=speech_rate,
            pitch_rate=pitch_rate,
        )
    except ExternalServiceError:
        raise
    except Exception as exc:
        raise ExternalServiceError(f"百炼语音合成调用失败: {exc}") from exc
    part_path = cache_path.with_suffix(".mp3.part")
    part_path.write_bytes(audio_bytes)
    os.replace(part_path, cache_path)
    return cache_path
