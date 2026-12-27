"""WeChat Channels CDN downloader (DoH Fake-IP bypass) and ISAAC64 head decryptor."""

import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from app.core.exceptions import ExternalServiceError, ValidationDomainError

M64 = 0xFFFFFFFFFFFFFFFF
GOLDEN = 0x9E3779B97F4A7C13
ENC_HEAD_LEN = 131072
ALLOWED_HOST_SUFFIXES = ("qq.com",)
DOH_ENDPOINTS = ("https://dns.alidns.com/resolve", "https://dns.google/resolve")
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36"
)


def _mix_isaac(s: list[int]) -> list[int]:
    a, b, c, d, e, f, g, h = s
    a = (a - e) & M64; f ^= h >> 9; h = (h + a) & M64  # noqa: E702
    b = (b - f) & M64; g ^= (a << 9) & M64; a = (a + b) & M64  # noqa: E702
    c = (c - g) & M64; h ^= b >> 23; b = (b + c) & M64  # noqa: E702
    d = (d - h) & M64; a ^= (c << 15) & M64; c = (c + d) & M64  # noqa: E702
    e = (e - a) & M64; b ^= d >> 14; d = (d + e) & M64  # noqa: E702
    f = (f - b) & M64; c ^= (e << 20) & M64; e = (e + f) & M64  # noqa: E702
    g = (g - c) & M64; d ^= f >> 17; f = (f + g) & M64  # noqa: E702
    h = (h - d) & M64; e ^= (g << 14) & M64; g = (g + h) & M64  # noqa: E702
    return [a, b, c, d, e, f, g, h]


def _isaac_shift(aa: int, step: int) -> int:
    mod = step & 3
    if mod == 0:
        return ~(aa ^ ((aa << 21) & M64)) & M64
    if mod == 1:
        return aa ^ (aa >> 5)
    if mod == 2:
        return aa ^ ((aa << 12) & M64)
    return aa ^ (aa >> 33)


class Isaac64:
    """ISAAC64 CSPRNG matching WeChat Channels video encryption keystream."""

    def __init__(self, seed: int) -> None:
        self.rsl = [0] * 256
        self.rsl[0] = seed & M64
        self.mm = [0] * 256
        self.aa = self.bb = self.cc = 0
        state = [GOLDEN] * 8
        for _ in range(4):
            state = _mix_isaac(state)
        self._seed_pass(state, self.rsl)
        self._seed_pass(state, self.mm)
        self._generate()
        self.cnt = 255

    def _seed_pass(self, state: list[int], source: list[int]) -> None:
        for i in range(0, 256, 8):
            for j in range(8):
                state[j] = (state[j] + source[i + j]) & M64
            mixed = _mix_isaac(state)
            state[:] = mixed
            self.mm[i : i + 8] = mixed

    def _generate(self) -> None:
        mm, rsl = self.mm, self.rsl
        self.cc = (self.cc + 1) & M64
        aa, bb = self.aa, (self.bb + self.cc) & M64
        for i in range(256):
            aa = (_isaac_shift(aa, i) + mm[(i + 128) & 255]) & M64
            x = mm[i]
            y = (mm[(x >> 3) & 255] + aa + bb) & M64
            mm[i] = y
            bb = (mm[(y >> 11) & 255] + x) & M64
            rsl[i] = bb
        self.aa, self.bb = aa, bb

    def next_u64(self) -> int:
        val = self.rsl[self.cnt]
        if self.cnt == 0:
            self._generate()
            self.cnt = 255
        else:
            self.cnt -= 1
        return val


def decrypt_channels_head(data: bytearray, *, decode_key: int) -> None:
    n = min(ENC_HEAD_LEN, len(data))
    if n <= 0:
        return
    gen = Isaac64(decode_key)
    ks = bytearray()
    while len(ks) < n:
        ks.extend(gen.next_u64().to_bytes(8, "big"))
    decrypted = int.from_bytes(data[:n], "big") ^ int.from_bytes(ks[:n], "big")
    data[:n] = decrypted.to_bytes(n, "big")


def validate_channels_media_url(url: str, *, url_token: str = "", decode_key: str = "") -> str:
    full_url = f"{url.strip()}{url_token.strip()}"
    parsed = urllib.parse.urlsplit(full_url)
    host = (parsed.hostname or "").lower()
    allowed = any(host == s or host.endswith(f".{s}") for s in ALLOWED_HOST_SUFFIXES)
    if parsed.scheme not in ("https", "http") or not allowed:
        raise ValidationDomainError("不受信任的视频号媒体域名，仅允许 *.qq.com")
    cleaned_key = decode_key.strip()
    if cleaned_key and (not cleaned_key.isdigit() or int(cleaned_key) >= (1 << 64)):
        raise ValidationDomainError("无效的视频号解密密钥 (decodeKey)")
    return full_url


def _is_media_cdn_host(host: str) -> bool:
    return bool(re.fullmatch(r"finder(?:a\d+)?\.video\.qq\.com", host.lower()))


def _has_global_system_dns(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError:
        return False
    return bool(infos) and all(ipaddress.ip_address(info[4][0]).is_global for info in infos)


def _fetch_doh_ips(direct: urllib.request.OpenerDirector, *, endpoint: str, host: str) -> list[str]:
    with direct.open(f"{endpoint}?name={host}&type=A", timeout=5) as resp:
        payload: dict[str, Any] = json.load(resp)
    return [
        str(ans["data"])
        for ans in payload.get("Answer", [])
        if ans.get("type") == 1 and ipaddress.ip_address(str(ans["data"])).is_global
    ]


def _query_doh_global_ip(host: str) -> str:
    direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    last_err: Exception | None = None
    for endpoint in DOH_ENDPOINTS:
        try:
            ips = _fetch_doh_ips(direct, endpoint=endpoint, host=host)
            if ips:
                return ips[0]
        except Exception as exc:
            last_err = exc
    raise ExternalServiceError(f"视频号 CDN 域名解析失败: {last_err}")


def _resolve_connect_host(host: str) -> str:
    if not _is_media_cdn_host(host) or _has_global_system_dns(host):
        return host
    return _query_doh_global_ip(host)


def _create_media_socket(
    address: tuple[str, int],
    timeout: float | None = None,
    source_address: tuple[str, int] | None = None,
) -> socket.socket:
    host, port = address
    resolved = _resolve_connect_host(host)
    return socket.create_connection((resolved, port), timeout, source_address)


class _MediaHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._create_connection = _create_media_socket  # type: ignore[assignment]


class _MediaHTTPSHandler(urllib.request.HTTPSHandler):
    def __init__(self) -> None:
        self._ssl_ctx = ssl.create_default_context()
        super().__init__(context=self._ssl_ctx)

    def https_open(self, req: urllib.request.Request) -> http.client.HTTPResponse:
        return self.do_open(  # type: ignore[return-value]
            _MediaHTTPSConnection,
            req,
            context=self._ssl_ctx,
        )


def _stream_to_part_file(
    opener: urllib.request.OpenerDirector,
    *,
    req: urllib.request.Request,
    part_path: Path,
) -> tuple[int, str | None]:
    with opener.open(req, timeout=45) as resp, part_path.open("wb") as out:
        if resp.status != 200:
            raise ExternalServiceError(f"视频号下载响应异常 (HTTP {resp.status})")
        expected: str | None = resp.headers.get("Content-Length")
        total = 0
        while chunk := resp.read(1 << 20):
            out.write(chunk)
            total += len(chunk)
        return total, expected


def _download_raw_stream(full_url: str, part_path: Path) -> int:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _MediaHTTPSHandler())
    req = urllib.request.Request(
        full_url,
        headers={"User-Agent": USER_AGENT, "Referer": "https://channels.weixin.qq.com/"},
    )
    try:
        total, expected = _stream_to_part_file(opener, req=req, part_path=part_path)
    except ExternalServiceError:
        raise
    except Exception as exc:
        raise ExternalServiceError(
            f"视频号流下载失败（链接可能已过期，请在微信重新点开）: {exc}"
        ) from exc
    if expected is not None and total != int(expected):
        raise ExternalServiceError("视频号文件下载不完整，请重试")
    return total


def _decrypt_and_verify_mp4(part_path: Path, *, decode_key: str) -> None:
    with part_path.open("rb") as fh:
        already_mp4 = fh.read(12)[4:8] == b"ftyp"
    cleaned_key = decode_key.strip()
    if cleaned_key and not already_mp4:
        with part_path.open("r+b") as fh:
            head = bytearray(fh.read(ENC_HEAD_LEN))
            decrypt_channels_head(head, decode_key=int(cleaned_key))
            fh.seek(0)
            fh.write(head)
    with part_path.open("rb") as fh:
        sig = fh.read(12)
    if sig[4:8] != b"ftyp":
        raise ExternalServiceError("视频解密后不是有效 MP4 文件，请检查 decodeKey 是否匹配")


def download_and_decrypt_channels_video(
    *,
    url: str,
    url_token: str,
    decode_key: str,
    dest_path: Path,
) -> int:
    full_url = validate_channels_media_url(url, url_token=url_token, decode_key=decode_key)
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    part_path = dest_path.with_suffix(".mp4.part")
    try:
        total = _download_raw_stream(full_url, part_path)
        _decrypt_and_verify_mp4(part_path, decode_key=decode_key)
        os.replace(part_path, dest_path)
        return total
    except Exception:
        part_path.unlink(missing_ok=True)
        raise
