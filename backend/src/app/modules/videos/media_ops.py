import asyncio
import re
import subprocess
from pathlib import Path
from typing import Any

import httpx
import imageio_ffmpeg
import structlog

from app.core.exceptions import ExternalServiceError, ValidationDomainError
from app.modules.settings.schemas import RuntimeConfig

logger = structlog.get_logger(__name__)


def format_timestamp(sec: float) -> str:
    total = max(0, int(sec))
    hours, rem = divmod(total, 3600)
    minutes, seconds = divmod(rem, 60)
    if hours > 0:
        return f"{hours:02d}:{minutes:02d}:{seconds:02d}"
    return f"{minutes:02d}:{seconds:02d}"


def get_ffmpeg_bin() -> str:
    return imageio_ffmpeg.get_ffmpeg_exe()


def probe_video_metadata(video_path: Path) -> tuple[float, int, int]:
    res = subprocess.run(
        [get_ffmpeg_bin(), "-i", str(video_path)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    info = res.stderr or ""
    duration = _parse_duration(info)
    width, height = _parse_dimensions(info)
    return duration, width, height


def _parse_duration(info: str) -> float:
    match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", info)
    if not match:
        return 0.0
    return int(match.group(1)) * 3600 + int(match.group(2)) * 60 + float(match.group(3))


def _parse_dimensions(info: str) -> tuple[int, int]:
    for line in info.splitlines():
        if "Video:" not in line:
            continue
        match = re.search(r"\b(\d{2,5})x(\d{2,5})\b", line)
        if match:
            return int(match.group(1)), int(match.group(2))
    return 0, 0


def generate_thumbnail(video_path: Path, thumb_path: Path, duration_sec: float) -> bool:
    seek = min(1.0, max(0.1, duration_sec * 0.25)) if duration_sec > 0 else 0.5
    res = subprocess.run(
        [
            get_ffmpeg_bin(),
            "-y",
            "-ss",
            f"{seek:.2f}",
            "-i",
            str(video_path),
            "-vframes",
            "1",
            "-vf",
            "scale=640:-2",
            "-q:v",
            "3",
            str(thumb_path),
        ],
        capture_output=True,
        check=False,
    )
    return res.returncode == 0 and thumb_path.exists()


def extract_audio_wav(video_path: Path, wav_path: Path) -> None:
    res = subprocess.run(
        [
            get_ffmpeg_bin(),
            "-y",
            "-i",
            str(video_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-c:a",
            "pcm_s16le",
            str(wav_path),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if res.returncode != 0 or not wav_path.exists():
        raise ExternalServiceError(
            f"FFmpeg 音频提取失败（视频可能不含音轨）: {res.stderr[-300:]}"
        )


def fallback_split_segments(text: str, duration_sec: float) -> list[dict[str, Any]]:
    parts = [p.strip() for p in re.split(r"(?<=[。！？!?\n])", text) if p.strip()]
    if not parts:
        return []
    total_chars = sum(len(p) for p in parts) or 1
    dur = max(1.0, duration_sec)
    cursor = 0.0
    segments: list[dict[str, Any]] = []
    for part in parts:
        seg_dur = (len(part) / total_chars) * dur
        segments.append(
            {"start": round(cursor, 2), "end": round(cursor + seg_dur, 2), "text": part}
        )
        cursor += seg_dur
    return segments


def _transcribe_dashscope(
    wav_path: Path,
    *,
    api_key: str,
    model: str,
    duration_sec: float,
) -> tuple[str, list[dict[str, Any]]]:
    import dashscope
    from dashscope.audio.asr import Recognition  # pyright: ignore[reportMissingImports]

    dashscope.api_key = api_key
    recognition = Recognition(
        model=model or "paraformer-realtime-v2",
        format="wav",
        sample_rate=16000,
        language_hints=["zh", "en"],
        callback=None,
    )
    result = recognition.call(str(wav_path))
    if getattr(result, "status_code", None) != 200:
        msg = getattr(result, "message", None) or str(result)
        raise ExternalServiceError(f"阿里云百炼 ASR 调用失败: {msg}")
    return _parse_dashscope_sentences(result.get_sentence() or [], duration_sec)


def _parse_dashscope_sentences(
    sentences: Any, duration_sec: float
) -> tuple[str, list[dict[str, Any]]]:
    items = [sentences] if isinstance(sentences, dict) else list(sentences)
    segments: list[dict[str, Any]] = []
    texts: list[str] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        text = str(item.get("text") or "").strip()
        if not text:
            continue
        begin_ms, end_ms = item.get("begin_time"), item.get("end_time")
        start_sec = round(float(begin_ms) / 1000.0, 2) if begin_ms is not None else 0.0
        end_sec = round(float(end_ms) / 1000.0, 2) if end_ms is not None else start_sec + 2.0
        segments.append({"start": start_sec, "end": end_sec, "text": text})
        texts.append(text)
    full_text = "\n".join(texts).strip()
    if full_text and not segments:
        segments = fallback_split_segments(full_text, duration_sec)
    return full_text, segments


async def _transcribe_openai_compat(
    wav_path: Path,
    *,
    base_url: str,
    api_key: str,
    model: str,
    duration_sec: float,
) -> tuple[str, list[dict[str, Any]]]:
    url = base_url.rstrip("/") + "/audio/transcriptions"
    headers = {"Authorization": f"Bearer {api_key}"}
    payload = await _post_transcription_audio(url, headers=headers, wav_path=wav_path, model=model)
    full_text = str(payload.get("text") or "").strip()
    segments = _parse_openai_segments(payload.get("segments") or [])
    if full_text and not segments:
        segments = fallback_split_segments(full_text, duration_sec)
    return full_text, segments


async def _post_transcription_audio(
    url: str,
    *,
    headers: dict[str, str],
    wav_path: Path,
    model: str,
) -> dict[str, Any]:
    audio_bytes = await asyncio.to_thread(wav_path.read_bytes)
    async with httpx.AsyncClient(timeout=180.0) as client:
        data = {"model": model or "whisper-1", "response_format": "verbose_json"}
        resp = await client.post(
            url, headers=headers, data=data, files={"file": ("audio.wav", audio_bytes, "audio/wav")}
        )
        if resp.status_code >= 400:
            data["response_format"] = "json"
            resp = await client.post(
                url,
                headers=headers,
                data=data,
                files={"file": ("audio.wav", audio_bytes, "audio/wav")},
            )
    if resp.status_code >= 400:
        raise ExternalServiceError(f"ASR 接口返回 HTTP {resp.status_code}: {resp.text[:300]}")
    return dict(resp.json())


def _parse_openai_segments(raw_segments: list[Any]) -> list[dict[str, Any]]:
    segments: list[dict[str, Any]] = []
    for item in raw_segments:
        if not isinstance(item, dict):
            continue
        text = str(item.get("text") or "").strip()
        if not text:
            continue
        segments.append(
            {
                "start": round(float(item.get("start") or 0.0), 2),
                "end": round(float(item.get("end") or 0.0), 2),
                "text": text,
            }
        )
    return segments


async def transcribe_audio_file(
    wav_path: Path,
    *,
    cfg: RuntimeConfig,
    duration_sec: float,
) -> tuple[str, list[dict[str, Any]]]:
    api_key = cfg.asr_api_key or cfg.llm_api_key
    if not api_key:
        raise ValidationDomainError("尚未配置语音转写 (ASR) API Key，请先在「系统设置」填写。")
    base_url = cfg.asr_base_url or cfg.llm_base_url
    if cfg.asr_provider != "dashscope":
        return await _transcribe_openai_compat(
            wav_path,
            base_url=base_url,
            api_key=api_key,
            model=cfg.asr_model,
            duration_sec=duration_sec,
        )
    try:
        return await asyncio.to_thread(
            _transcribe_dashscope,
            wav_path,
            api_key=api_key,
            model=cfg.asr_model,
            duration_sec=duration_sec,
        )
    except Exception as exc:
        if base_url and "maas.aliyuncs.com" in base_url:
            logger.warning("dashscope_asr_fallback", error=str(exc))
            return await _transcribe_openai_compat(
                wav_path,
                base_url=base_url,
                api_key=api_key,
                model=cfg.asr_model,
                duration_sec=duration_sec,
            )
        raise


def format_transcript_markdown(
    *,
    video_id: str,
    title: str,
    filename: str,
    duration_sec: float,
    width: int,
    height: int,
    segments: list[dict[str, Any]],
    full_text: str,
    source_platform: str = "upload",
    source_author: str = "",
) -> str:
    platform_map = {"wechat_channels": "微信视频号", "douyin": "抖音", "upload": "本地上传"}
    lines = [
        f"# {title}",
        "",
        f"- **视频 ID**：`{video_id}`",
        f"- **来源平台**：{platform_map.get(source_platform, source_platform)}",
    ]
    if source_author:
        lines.append(f"- **原作者**：{source_author}")
    lines.extend(
        [
            f"- **原始文件名**：`{filename}`",
            f"- **视频时长**：`{format_timestamp(duration_sec)}`（{width}×{height}）",
            "",
            "## 带时间戳语音逐字稿",
            "",
        ]
    )
    if segments:
        for seg in segments:
            ts = format_timestamp(float(seg.get("start", 0)))
            lines.append(f"- **[{ts}]** {seg.get('text', '')}")
    else:
        lines.append(full_text or "（未能提取到语音文字）")
    return "\n".join(lines)
