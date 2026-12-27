"""Single-video Douyin downloader reading local browser cookies read-only in memory."""

import hashlib
import http.cookiejar
import os
import re
import sqlite3
import time
from collections.abc import Iterator
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from app.core.exceptions import ExternalServiceError, ValidationDomainError

_URL_RE = re.compile(r'https?://[^\s<>"\u3000，。；！）】]+')
_VIDEO_PATH_RE = re.compile(r"/video/\d+/?")
_MODAL_QUERY_RE = re.compile(r"(?:modal_id|vid)=\d+")
_ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


@dataclass(slots=True)
class DouyinDownloadResult:
    external_id: str
    title: str
    author: str
    source_url: str
    file_path: Path
    file_size: int


def _make_silent_ydl_logger() -> Any:
    from yt_dlp.cookies import YDLLogger

    class _SilentYdlLogger(YDLLogger):
        def info(self, *args: Any, **kwargs: Any) -> None:
            return None

        def warning(self, *args: Any, **kwargs: Any) -> None:
            return None

        def error(self, *args: Any, **kwargs: Any) -> None:
            return None

    return _SilentYdlLogger()


def _is_douyin_video_url(candidate: str) -> bool:
    parsed = urlsplit(candidate)
    host = (parsed.hostname or "").lower()
    valid_host = host in ("douyin.com", "www.iesdouyin.com") or host.endswith(".douyin.com")
    if not valid_host or parsed.username or parsed.password or parsed.port not in (None, 80, 443):
        return False
    return bool(
        host in ("v.douyin.com", "www.iesdouyin.com")
        or _VIDEO_PATH_RE.fullmatch(parsed.path)
        or _MODAL_QUERY_RE.search(parsed.query)
    )


def extract_douyin_share_url(text: str) -> str:
    if not isinstance(text, str) or not text.strip() or len(text) > 16384:
        raise ValidationDomainError("请粘贴有效的抖音视频链接或分享口令文案")
    for match in _URL_RE.findall(text):
        cleaned = match.rstrip(".,;!)]}")
        if _is_douyin_video_url(cleaned):
            return cleaned
    raise ValidationDomainError(
        "未识别到抖音单条视频链接，请粘贴 v.douyin.com 分享文案或 /video/ 链接"
    )


def compute_douyin_url_external_id(url: str) -> str:
    digest = hashlib.sha256(url.encode("utf-8")).hexdigest()[:24]
    return f"dy_{digest}"


def _allowed_cookie_domain(domain: str) -> bool:
    cleaned = domain.lstrip(".").lower()
    return cleaned == "douyin.com" or cleaned.endswith(".douyin.com")


def _build_cookie(
    *,
    domain: str,
    name: str,
    value: str,
    path: str,
    secure: bool,
    expires: int | None,
) -> http.cookiejar.Cookie:
    return http.cookiejar.Cookie(
        0,
        name,
        value,
        None,
        False,
        domain,
        True,
        domain.startswith("."),
        path or "/",
        True,
        secure,
        expires,
        not bool(expires),
        None,
        None,
        {},
    )


def _iter_profile_cookie_files(root: Path) -> Iterator[Path]:
    if not root.is_dir():
        return
    profiles = [
        p
        for p in root.iterdir()
        if p.is_dir() and (p.name == "Default" or p.name.startswith("Profile "))
    ]
    for prof in profiles:
        candidates = (prof / "Network" / "Cookies", prof / "Cookies")
        yield from (db for db in candidates if db.is_file())


def _iter_chromium_dbs(local_base: Path) -> Iterator[tuple[str, Path, Path]]:
    specs = (("Chrome", "Google/Chrome/User Data"), ("Edge", "Microsoft/Edge/User Data"))
    for label, rel in specs:
        root = local_base / rel
        for db in _iter_profile_cookie_files(root):
            yield label, root, db


def _iter_browser_cookie_dbs() -> Iterator[tuple[str, Path, Path]]:
    home = Path.home()
    local_roots = {
        home / "AppData" / "Local",
        Path(os.environ.get("LOCALAPPDATA", home / "AppData" / "Local")),
    }
    for base in sorted(local_roots):
        yield from _iter_chromium_dbs(base)
    ff_root = home / "AppData" / "Roaming" / "Mozilla" / "Firefox" / "Profiles"
    if ff_root.is_dir():
        for db in ff_root.glob("*/cookies.sqlite"):
            yield "Firefox", ff_root, db


def _read_firefox_cookies(conn: sqlite3.Connection) -> tuple[http.cookiejar.CookieJar, int]:
    jar = http.cookiejar.CookieJar()
    now = time.time()
    rows = conn.execute(
        "SELECT host,name,value,path,isSecure,expiry FROM moz_cookies "
        "WHERE host='douyin.com' OR host LIKE '%.douyin.com'"
    )
    for host, name, value, path, secure, expiry in rows:
        if _allowed_cookie_domain(host) and value and (not expiry or expiry > now):
            exp = int(expiry) if expiry else None
            jar.set_cookie(
                _build_cookie(
                    domain=host,
                    name=name,
                    value=value,
                    path=path,
                    secure=bool(secure),
                    expires=exp,
                )
            )
    return jar, 0


def _decrypt_chrome_value(
    decryptor: Any, *, raw_val: str, encrypted: bytes
) -> tuple[str, bool]:
    if raw_val:
        return raw_val, False
    if not encrypted or encrypted[:3] == b"v20":
        return "", bool(encrypted)
    try:
        return str(decryptor.decrypt(encrypted) or ""), False
    except Exception:
        return "", True


def _chromium_row_to_cookie(
    decryptor: Any, row: tuple[Any, ...], *, now: float
) -> tuple[http.cookiejar.Cookie | None, bool]:
    host, name, val, encrypted, path, secure, expiry = row
    if not _allowed_cookie_domain(host):
        return None, False
    expires = int(expiry / 1_000_000 - 11644473600) if expiry else None
    if expires and expires <= now:
        return None, False
    plain, was_blocked = _decrypt_chrome_value(
        decryptor, raw_val=val, encrypted=bytes(encrypted or b"")
    )
    if not plain:
        return None, was_blocked
    cookie = _build_cookie(
        domain=host,
        name=name,
        value=plain,
        path=path,
        secure=bool(secure),
        expires=expires,
    )
    return cookie, was_blocked


def _read_chromium_cookies(
    conn: sqlite3.Connection, *, root: Path
) -> tuple[http.cookiejar.CookieJar, int]:
    from yt_dlp.cookies import WindowsChromeCookieDecryptor

    jar = http.cookiejar.CookieJar()
    blocked = 0
    version_row = conn.execute("SELECT value FROM meta WHERE key='version'").fetchone()
    meta_ver = int(version_row[0]) if version_row else 20
    decryptor = WindowsChromeCookieDecryptor(
        str(root), _make_silent_ydl_logger(), meta_version=meta_ver
    )
    rows = conn.execute(
        "SELECT host_key,name,value,encrypted_value,path,is_secure,expires_utc FROM cookies "
        "WHERE host_key='douyin.com' OR host_key LIKE '%.douyin.com'"
    )
    now = time.time()
    for row in rows:
        cookie, was_blocked = _chromium_row_to_cookie(decryptor, row, now=now)
        blocked += int(was_blocked)
        if cookie is not None:
            jar.set_cookie(cookie)
    return jar, blocked


def _probe_single_cookie_db(
    *, label: str, root: Path, db: Path
) -> tuple[http.cookiejar.CookieJar, int]:
    uri = db.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, timeout=1.0)) as conn:
        if label == "Firefox":
            return _read_firefox_cookies(conn)
        return _read_chromium_cookies(conn, root=root)


def load_douyin_browser_cookies() -> tuple[http.cookiejar.CookieJar, str]:
    best: tuple[tuple[bool, bool, int], http.cookiejar.CookieJar, str] | None = None
    locked = blocked = 0
    for label, root, db in _iter_browser_cookie_dbs():
        try:
            jar, denied = _probe_single_cookie_db(label=label, root=root, db=db)
            blocked += denied
            names = {c.name for c in jar}
            score = (bool(names & {"sessionid", "sessionid_ss"}), "s_v_web_id" in names, len(jar))
            if len(jar) > 0 and (best is None or score > best[0]):
                best = (score, jar, label)
        except (OSError, sqlite3.Error, ValueError):
            locked += 1
    if best is not None:
        return best[1], best[2]
    if blocked:
        raise ExternalServiceError(
            "浏览器抖音会话受应用绑定加密保护，请先在 Firefox 登录抖音后重试"
        )
    if locked:
        raise ExternalServiceError(
            "浏览器 Cookie 数据库被占用，请完全退出 Chrome/Edge 后重试或使用 Firefox"
        )
    raise ValidationDomainError("未找到本机浏览器抖音会话，请先在 Chrome、Edge 或 Firefox 登录抖音")


def _build_ytdlp_options(target_file: Path) -> dict[str, Any]:
    return {
        "proxy": "",
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 25,
        "retries": 2,
        "windowsfilenames": True,
        "format": "best[ext=mp4]/best",
        "overwrites": True,
        "outtmpl": str(target_file),
    }


def _run_ytdlp_extract(
    url: str, *, jar: http.cookiejar.CookieJar, target_file: Path
) -> Any:
    from yt_dlp import YoutubeDL

    with YoutubeDL(_build_ytdlp_options(target_file)) as ydl:  # type: ignore[arg-type]
        for cookie in jar:
            ydl.cookiejar.set_cookie(cookie)
        return ydl.extract_info(url, download=True)


def download_douyin_video(*, share_text: str, target_file: Path) -> DouyinDownloadResult:
    url = extract_douyin_share_url(share_text)
    jar, _browser = load_douyin_browser_cookies()
    target_file.parent.mkdir(parents=True, exist_ok=True)
    try:
        info = _run_ytdlp_extract(url, jar=jar, target_file=target_file)
    except Exception as exc:
        msg = _ANSI_RE.sub("", str(exc))[:500]
        if "cookie" in msg.lower() or "fresh" in msg.lower():
            msg = "抖音要求会话验证，请先在浏览器打开抖音网页刷新登录态后重试"
        raise ExternalServiceError(f"抖音视频下载失败: {msg}") from exc
    if not isinstance(info, dict) or info.get("_type") in ("playlist", "multi_video"):
        raise ValidationDomainError("仅支持单条抖音视频，暂不支持合集、图文和直播")
    if not target_file.is_file() or target_file.stat().st_size == 0:
        raise ExternalServiceError("抖音下载未生成有效视频文件")
    vid = str(info.get("id") or "").strip()
    ext_id = f"dy_{vid}" if vid else compute_douyin_url_external_id(url)
    return DouyinDownloadResult(
        external_id=ext_id,
        title=str(info.get("title") or "抖音视频").strip(),
        author=str(info.get("uploader") or info.get("creator") or "").strip(),
        source_url=url,
        file_path=target_file,
        file_size=target_file.stat().st_size,
    )
