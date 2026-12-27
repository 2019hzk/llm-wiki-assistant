"""Read-only scanner for PC WeChat 4.2+ Channels LiteApp IndexedDB cache."""

import hashlib
import json
import os
import struct
import urllib.parse
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_UTF16_MARKERS = ("objectDesc".encode("utf-16-le"), "object_desc".encode("utf-16-le"))
_UTF8_MARKERS = (b"objectDesc", b"object_desc")
_MAX_SNAPPY_BYTES = 64 * 1024 * 1024


@dataclass(slots=True)
class WechatRawCandidate:
    external_id: str
    feed_id: str
    title: str
    author: str
    url: str
    url_token: str
    decode_key: str
    captured_at_ms: int


def compute_channels_external_id(url: str, *, url_token: str = "") -> str:
    full_url = f"{url}{url_token}"
    parsed = urllib.parse.urlsplit(full_url)
    enc_keys = urllib.parse.parse_qs(parsed.query).get("encfilekey")
    seed_key = enc_keys[0] if enc_keys else full_url
    digest = hashlib.sha256(seed_key.encode("utf-8")).hexdigest()[:24]
    return f"wx_{digest}"


def _read_snappy_varint(data: bytes) -> tuple[int, int]:
    pos = 0
    value = 0
    shift = 0
    while pos < len(data):
        byte = data[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if not (byte & 0x80):
            return value, pos
        shift += 7
        if shift > 35:
            raise ValueError("Invalid Snappy varint")
    raise ValueError("Truncated Snappy varint")


def _read_snappy_op(data: bytes, *, pos: int, tag: int) -> tuple[int, int, int]:
    ttype = tag & 0x03
    if ttype == 0:
        length = (tag >> 2) + 1
        if length <= 60:
            return 0, length, pos
        extra = length - 60
        if pos + extra > len(data):
            return -1, 0, len(data)
        real_len = int.from_bytes(data[pos : pos + extra], "little") + 1
        return 0, real_len, pos + extra
    if ttype == 1 and pos < len(data):
        return ((tag & 0xE0) << 3) | data[pos], ((tag >> 2) & 0x07) + 4, pos + 1
    if ttype == 2 and pos + 2 <= len(data):
        return int.from_bytes(data[pos : pos + 2], "little"), (tag >> 2) + 1, pos + 2
    if ttype == 3 and pos + 4 <= len(data):
        return int.from_bytes(data[pos : pos + 4], "little"), (tag >> 2) + 1, pos + 4
    return -1, 0, len(data)


def _copy_snappy_backref(out: bytearray, *, offset: int, length: int) -> bool:
    if offset <= 0 or offset > len(out):
        return False
    if offset >= length:
        start = len(out) - offset
        out.extend(out[start : start + length])
        return True
    for _ in range(length):
        out.append(out[-offset])
    return True


def snappy_decompress(data: bytes) -> bytes:
    ulen, pos = _read_snappy_varint(data)
    if ulen <= 0 or ulen > _MAX_SNAPPY_BYTES:
        raise ValueError("Unreasonable Snappy uncompressed size")
    out = bytearray()
    n = len(data)
    while pos < n:
        tag = data[pos]
        offset, length, pos = _read_snappy_op(data, pos=pos + 1, tag=tag)
        if offset < 0:
            break
        if offset == 0:
            end = min(n, pos + length)
            out.extend(data[pos:end])
            pos = end
        elif not _copy_snappy_backref(out, offset=offset, length=length):
            break
    return bytes(out)


def _iter_wal_block_chunks(block: bytes) -> Iterator[tuple[int, bytes]]:
    pos = 0
    limit = len(block)
    while pos + 7 <= limit:
        _, length, rtype = struct.unpack_from("<IHB", block, pos)
        pos += 7
        if rtype == 0 or pos + length > limit:
            break
        yield rtype, block[pos : pos + length]
        pos += length


def _iter_all_wal_chunks(raw: bytes) -> Iterator[tuple[int, bytes]]:
    for off in range(0, len(raw), 32768):
        yield from _iter_wal_block_chunks(raw[off : off + 32768])


def iter_leveldb_log_records(raw: bytes) -> Iterator[bytes]:
    buf = bytearray()
    in_frag = False
    for rtype, chunk in _iter_all_wal_chunks(raw):
        if rtype == 1:
            yield chunk
            buf.clear()
            in_frag = False
        elif rtype == 2:
            buf = bytearray(chunk)
            in_frag = True
        elif rtype == 3 and in_frag:
            buf.extend(chunk)
        elif rtype == 4 and in_frag:
            buf.extend(chunk)
            yield bytes(buf)
            buf.clear()
            in_frag = False


def _try_snappy_at(raw: bytes, *, pos: int) -> bytes | None:
    if raw[pos + 2] != 0x02:
        return None
    try:
        dec = snappy_decompress(raw[pos + 3 :])
    except ValueError:
        return None
    return dec if len(dec) >= 32 else None


def _iter_candidate_buffers(raw: bytes) -> Iterator[bytes]:
    yield raw
    idx = 0
    while True:
        pos = raw.find(b"\xff", idx)
        if pos < 0 or pos + 6 >= len(raw):
            break
        idx = pos + 1
        dec = _try_snappy_at(raw, pos=pos)
        if dec is not None:
            yield dec


def _find_opening_braces(text: str, *, before_pos: int) -> list[int]:
    brace = before_pos
    starts: list[int] = []
    while len(starts) < 12:
        brace = text.rfind("{", 0, brace)
        if brace < 0:
            break
        if brace + 1 < len(text) and text[brace + 1] == '"':
            starts.append(brace)
    starts.reverse()
    return starts


def _decode_first_enclosing_dict(
    decoder: json.JSONDecoder,
    text: str,
    *,
    mpos: int,
    tried: set[int],
) -> tuple[dict[str, Any] | None, int]:
    for start in _find_opening_braces(text, before_pos=mpos):
        if start in tried:
            continue
        tried.add(start)
        try:
            obj, end = decoder.raw_decode(text, start)
        except ValueError:
            continue
        if isinstance(obj, dict) and end > mpos:
            return obj, end
    return None, mpos


def _decode_json_dicts(text: str, *, marker: str) -> list[dict[str, Any]]:
    decoder = json.JSONDecoder()
    results: list[dict[str, Any]] = []
    tried: set[int] = set()
    cursor = 0
    while True:
        mpos = text.find(marker, cursor)
        if mpos < 0:
            return results
        cursor = mpos + len(marker)
        obj, end = _decode_first_enclosing_dict(decoder, text, mpos=mpos, tried=tried)
        if obj is not None:
            results.append(obj)
            cursor = max(cursor, end)


def _parse_object_desc(raw_desc: Any) -> dict[str, Any] | None:
    if isinstance(raw_desc, dict):
        return raw_desc
    if not isinstance(raw_desc, str):
        return None
    try:
        parsed = json.loads(raw_desc)
        return parsed if isinstance(parsed, dict) else None
    except ValueError:
        return None


def _candidate_from_feed_obj(
    obj: Any,
    *,
    captured_at_ms: int = 0,
    fallback_id: str = "",
) -> WechatRawCandidate | None:
    if not isinstance(obj, dict):
        return None
    desc = _parse_object_desc(obj.get("objectDesc") or obj.get("object_desc"))
    media_list = desc.get("media") if desc else None
    if not desc or not isinstance(media_list, list) or not media_list:
        return None
    media0 = media_list[0]
    if not isinstance(media0, dict) or not media0.get("url"):
        return None
    if desc.get("mediaType", desc.get("media_type")) not in (None, 4):
        return None
    url = str(media0.get("url") or "").strip()
    url_token = str(media0.get("urlToken") or media0.get("url_token") or "")
    raw_key = (
        media0.get("decodeKey")
        if media0.get("decodeKey") is not None
        else media0.get("decode_key")
    )
    raw_contact = obj.get("contact")
    contact = raw_contact if isinstance(raw_contact, dict) else {}
    return WechatRawCandidate(
        external_id=compute_channels_external_id(url, url_token=url_token),
        feed_id=str(obj.get("id") or fallback_id or ""),
        title=str(desc.get("description") or "").strip(),
        author=str(contact.get("nickname") or obj.get("nickname") or "").strip(),
        url=url,
        url_token=url_token,
        decode_key="" if raw_key is None else str(raw_key).strip(),
        captured_at_ms=max(0, int(captured_at_ms or 0)),
    )


def _unwrap_feed_entry(key: str, entry: Any) -> WechatRawCandidate | None:
    if not isinstance(entry, dict):
        return None
    raw_ts = entry.get("createTime")
    ts_ms = int(raw_ts) if isinstance(raw_ts, (int, float)) else 0
    fid = str(entry.get("feedId") or key or "")
    data = entry.get("data")
    if isinstance(data, dict):
        inner = data.get("data")
        target = inner.get("object") if isinstance(inner, dict) else data.get("object")
        found = _candidate_from_feed_obj(target, captured_at_ms=ts_ms, fallback_id=fid)
        if found is not None:
            return found
    return _candidate_from_feed_obj(entry, captured_at_ms=ts_ms, fallback_id=fid)


def _collect_candidates_from_dict(mapping: dict[str, Any]) -> list[WechatRawCandidate]:
    direct = _candidate_from_feed_obj(mapping)
    if direct is not None:
        return [direct]
    items: list[WechatRawCandidate] = []
    for key, val in mapping.items():
        candidate = _unwrap_feed_entry(str(key), val)
        if candidate is not None:
            items.append(candidate)
    return items


def _extract_from_text(text: str) -> list[WechatRawCandidate]:
    found: list[WechatRawCandidate] = []
    for marker in ("objectDesc", "object_desc"):
        if marker in text:
            for mapping in _decode_json_dicts(text, marker=marker):
                found.extend(_collect_candidates_from_dict(mapping))
    return found


def _decode_utf16_slice(buf: bytes) -> str:
    start = buf.find(b'{\x00"\x00')
    if start < 0:
        return ""
    end = len(buf) - 1 if (len(buf) - start) % 2 else len(buf)
    return buf[start:end].decode("utf-16-le", "ignore")


def parse_idb_bytes(raw: bytes) -> list[WechatRawCandidate]:
    results: list[WechatRawCandidate] = []
    for buf in _iter_candidate_buffers(raw):
        if any(m in buf for m in _UTF16_MARKERS):
            results.extend(_extract_from_text(_decode_utf16_slice(buf)))
        if any(m in buf for m in _UTF8_MARKERS):
            results.extend(_extract_from_text(buf.decode("utf-8", "ignore")))
    return results


def get_wechat_profiles_root() -> Path:
    appdata = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))
    return appdata / "Tencent" / "xwechat" / "radium" / "web" / "profiles"


def _list_profile_idb_files(profile_dir: Path) -> list[Path]:
    idb = profile_dir / "IndexedDB"
    ldb_dir = idb / "weixin_xworker_0.indexeddb.leveldb"
    blob_dir = idb / "weixin_xworker_0.indexeddb.blob"
    files: list[Path] = []
    if ldb_dir.is_dir():
        files.extend(
            fp for fp in ldb_dir.iterdir() if fp.is_file() and fp.suffix in (".log", ".ldb")
        )
    if blob_dir.is_dir():
        files.extend(fp for fp in blob_dir.rglob("*") if fp.is_file())
    return files


def _scan_idb_file(fp: Path) -> list[WechatRawCandidate]:
    try:
        raw = fp.read_bytes()
    except OSError:
        return []
    chunks = list(iter_leveldb_log_records(raw)) if fp.suffix == ".log" else []
    targets = chunks or [raw]
    out: list[WechatRawCandidate] = []
    for chunk in targets:
        out.extend(parse_idb_bytes(chunk))
    return out


def _merge_candidates(
    by_ext_id: dict[str, WechatRawCandidate], items: list[WechatRawCandidate]
) -> None:
    for item in items:
        prev = by_ext_id.get(item.external_id)
        if prev is None or item.captured_at_ms >= prev.captured_at_ms:
            by_ext_id[item.external_id] = item


def scan_wechat_candidates() -> tuple[bool, list[WechatRawCandidate]]:
    root = get_wechat_profiles_root()
    if not root.is_dir():
        return False, []
    try:
        profiles = [p for p in root.iterdir() if p.is_dir() and p.name.startswith("multitab_")]
    except OSError:
        return False, []
    if not profiles:
        return False, []
    all_files = [fp for prof in profiles for fp in _list_profile_idb_files(prof)]
    by_ext_id: dict[str, WechatRawCandidate] = {}
    for fp in all_files:
        _merge_candidates(by_ext_id, _scan_idb_file(fp))
    ordered = sorted(by_ext_id.values(), key=lambda c: c.captured_at_ms, reverse=True)
    return True, ordered
