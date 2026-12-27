import asyncio
import shutil
import wave
from pathlib import Path
from tempfile import TemporaryDirectory

from openai import APIStatusError

from app.agents.shared.llm_client import LLMClient
from app.core.exceptions import ValidationDomainError
from app.modules.settings.schemas import (
    ConnectionKind,
    ConnectionResult,
    DirectoryUsage,
    RuntimeConfig,
)
from app.modules.videos.archive_ops import reveal_in_windows_explorer
from app.modules.videos.media_ops import transcribe_audio_file


def _raise_walk_error(error: OSError) -> None:
    raise error


def directory_usage(folder: Path) -> DirectoryUsage:
    """Count logical file sizes without traversing links or Windows junctions."""
    usage = DirectoryUsage(size_bytes=None, free_bytes=None, total_bytes=None)
    try:
        if not folder.is_dir() or folder == folder.parent:
            return usage
        disk = shutil.disk_usage(folder)
        usage.free_bytes, usage.total_bytes = disk.free, disk.total
        size = 0
        for root, dirs, files in folder.walk(on_error=_raise_walk_error):
            dirs[:] = [name for name in dirs if not (root / name).is_junction()]
            for name in files:
                file = root / name
                if not file.is_symlink() and file.is_file():
                    size += file.stat().st_size
        usage.size_bytes = size
    except OSError:
        # Do not present a partial total as an accurate measurement.
        pass
    return usage


def open_directory(folder: Path) -> None:
    if not folder.is_dir():
        raise ValidationDomainError("目录不存在，请先确认并保存目录设置")
    try:
        reveal_in_windows_explorer(folder, select_file=False)
    except OSError as exc:
        raise ValidationDomainError("无法打开本地目录，请检查访问权限") from exc


def _write_sample(path: Path) -> None:
    with wave.open(str(path), "wb") as audio:
        audio.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        audio.writeframes(bytes(32000))


async def _check_transcription(cfg: RuntimeConfig) -> None:
    # Never upload the user's recordings or background music to run a test.
    temp = await asyncio.to_thread(TemporaryDirectory)
    try:
        sample = Path(temp.name) / "silence.wav"
        await asyncio.to_thread(_write_sample, sample)
        await transcribe_audio_file(sample, cfg=cfg, duration_sec=1.0)
    finally:
        await asyncio.to_thread(temp.cleanup)


async def check_connection(cfg: RuntimeConfig, kind: ConnectionKind) -> ConnectionResult:
    key = cfg.llm_api_key if kind == "llm" else cfg.asr_api_key
    if not key:
        return ConnectionResult(ok=False, message="请先配置并保存访问密钥")
    try:
        async with asyncio.timeout(28):
            if kind == "llm":
                await LLMClient().check_connection(cfg)
                return ConnectionResult(ok=True, message="规划和问答模型均已响应")
            await _check_transcription(cfg)
            return ConnectionResult(ok=True, message="语音服务已接受测试音频")
    except TimeoutError:
        message = "测试超时，请检查网络和服务地址"
    except APIStatusError as exc:
        message = f"服务返回 HTTP {exc.status_code}，请检查密钥、模型名称和服务额度"
    except Exception:
        # Provider errors can echo request metadata. Never forward them to the UI.
        message = "测试未通过，请检查网络、服务地址、密钥和模型名称"
    return ConnectionResult(ok=False, message=message)
