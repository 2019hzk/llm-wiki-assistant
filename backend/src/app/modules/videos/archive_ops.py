"""Local human-readable video archiving and Windows Explorer reveal helpers."""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

from app.core.exceptions import ValidationDomainError

_HASHTAG_RE = re.compile(r"#\S+")
_ILLEGAL_CHARS_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f]')
_RESERVED_WIN_NAMES = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }
)
_PLATFORM_LABELS = {
    "wechat_channels": "视频号",
    "douyin": "抖音",
}


def _clean_segment(text: str, *, max_len: int) -> str:
    first_line = (text or "").strip().splitlines()[0] if (text or "").strip() else ""
    no_tags = _HASHTAG_RE.sub("", first_line)
    cleaned = _ILLEGAL_CHARS_RE.sub("", no_tags).strip(" .")
    return cleaned[:max_len].rstrip(" .")


def build_readable_mp4_name(
    title: str,
    *,
    author: str = "",
    platform: str = "upload",
    fallback: str = "video",
    ext: str = ".mp4",
) -> str:
    clean_title = (
        _clean_segment(title, max_len=72)
        or _clean_segment(fallback, max_len=48)
        or "video"
    )
    clean_author = _clean_segment(author, max_len=28)
    label = _PLATFORM_LABELS.get(platform, "")
    parts = [f"[{label}]" if label else "", clean_author, "-" if clean_author else "", clean_title]
    stem = " ".join(p for p in parts if p).strip(" .") or "video"
    if stem.split(".")[0].upper() in _RESERVED_WIN_NAMES:
        stem = f"_{stem}"
    safe_ext = ext if ext.startswith(".") else f".{ext}"
    return f"{stem}{safe_ext}"


def _next_unique_path(folder: Path, filename: str) -> Path:
    candidate = folder / filename
    if not candidate.exists():
        return candidate
    stem = candidate.stem
    suffix = candidate.suffix
    idx = 2
    while True:
        alt = folder / f"{stem} ({idx}){suffix}"
        if not alt.exists():
            return alt
        idx += 1


def archive_original_video_locally(
    *,
    source_file: Path,
    save_dir: str,
    title: str,
    author: str = "",
    platform: str = "upload",
    fallback: str = "video",
) -> str:
    folder = Path(save_dir).expanduser().resolve()
    folder.mkdir(parents=True, exist_ok=True)
    filename = build_readable_mp4_name(
        title,
        author=author,
        platform=platform,
        fallback=fallback,
        ext=source_file.suffix.lower() or ".mp4",
    )
    dest = _next_unique_path(folder, filename)
    if dest.resolve() == source_file.resolve():
        return str(dest.resolve())
    try:
        os.link(source_file, dest)
    except OSError:
        shutil.copy2(source_file, dest)
    return str(dest.resolve())


def reveal_in_windows_explorer(target: Path, *, select_file: bool) -> str:
    if sys.platform != "win32":
        raise ValidationDomainError("仅在 Windows 本机运行后端时支持直接打开资源管理器")
    resolved = target.resolve()
    if select_file and resolved.is_file():
        subprocess.Popen(["explorer.exe", f"/select,{resolved}"])
        return str(resolved)
    folder = resolved if resolved.is_dir() else resolved.parent
    folder.mkdir(parents=True, exist_ok=True)
    os.startfile(str(folder))
    return str(folder)
