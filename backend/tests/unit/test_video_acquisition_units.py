"""Unit tests for WeChat 4.2+ IndexedDB parser, ISAAC64 decryption, Douyin guard, and archive."""

import json
import struct
from pathlib import Path

import pytest

from app.core.exceptions import ValidationDomainError
from app.modules.videos.archive_ops import (
    archive_original_video_locally,
    build_readable_mp4_name,
)
from app.modules.videos.channels_cache import (
    scan_wechat_candidates,
    snappy_decompress,
)
from app.modules.videos.channels_downloader import (
    ENC_HEAD_LEN,
    decrypt_channels_head,
    validate_channels_media_url,
)
from app.modules.videos.douyin_downloader import extract_douyin_share_url


def _encode_snappy_uncompressed(payload: bytes) -> bytes:
    """Build a valid Snappy stream using uncompressed literal chunks."""
    n = len(payload)
    varint = bytearray()
    rem = n
    while rem >= 0x80:
        varint.append((rem & 0x7F) | 0x80)
        rem >>= 7
    varint.append(rem)

    out = bytearray(varint)
    pos = 0
    while pos < n:
        chunk = payload[pos : pos + 4096]
        clen = len(chunk) - 1
        if clen < 60:
            out.append(clen << 2)
        else:
            out.append(61 << 2)
            out.extend(clen.to_bytes(2, "little"))
        out.extend(chunk)
        pos += len(chunk)
    return bytes(out)


def _encode_wal_record(rtype: int, data: bytes) -> bytes:
    return struct.pack("<IHB", 0, len(data), rtype) + data


def test_snappy_blink_utf16le_blob_and_wal_parsing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("APPDATA", str(tmp_path))
    prof = (
        tmp_path
        / "Tencent"
        / "xwechat"
        / "radium"
        / "web"
        / "profiles"
        / "multitab_unit"
        / "IndexedDB"
    )
    blob_dir = prof / "weixin_xworker_0.indexeddb.blob" / "1" / "00"
    ldb_dir = prof / "weixin_xworker_0.indexeddb.leveldb"
    blob_dir.mkdir(parents=True)
    ldb_dir.mkdir(parents=True)

    feed_payload = {
        "export_1001": {
            "feedId": "feed_1001",
            "createTime": 1766800000000,
            "data": {
                "data": {
                    "object": {
                        "id": "obj_1001",
                        "contact": {"nickname": "技术周刊"},
                        "objectDesc": {
                            "description": "微信 4.2 离线缓存解析测试 #AI #知识库",
                            "mediaType": 4,
                            "media": [
                                {
                                    "url": "https://findera1.video.qq.com/251/20302/stodownload?encfilekey=key_alpha",
                                    "urlToken": "&token=tok_1",
                                    "decodeKey": "987654321012345",
                                }
                            ],
                        },
                    }
                }
            },
        }
    }
    utf16_bytes = json.dumps(feed_payload, ensure_ascii=False).encode("utf-16-le")
    snappy_bytes = _encode_snappy_uncompressed(utf16_bytes)
    assert snappy_decompress(snappy_bytes) == utf16_bytes
    (blob_dir / "1f").write_bytes(b"\xff\x11\x02" + snappy_bytes)

    wal_feed = {
        "id": "obj_1002",
        "nickname": "开源日报",
        "object_desc": {
            "description": "WAL 分片日志捕获测试",
            "media_type": 4,
            "media": [
                {
                    "url": "https://finder.video.qq.com/251/20302/stodownload?encfilekey=key_beta",
                    "url_token": "&token=tok_2",
                    "decode_key": "123456789",
                }
            ],
        },
    }
    wal_json = json.dumps(wal_feed, ensure_ascii=False).encode("utf-8")
    half = len(wal_json) // 2
    wal_raw = _encode_wal_record(2, wal_json[:half]) + _encode_wal_record(4, wal_json[half:])
    (ldb_dir / "000003.log").write_bytes(wal_raw)

    found, items = scan_wechat_candidates()
    assert found is True
    assert len(items) == 2
    assert items[0].author == "技术周刊"
    assert items[0].decode_key == "987654321012345"
    assert items[0].url_token == "&token=tok_1"
    assert items[1].author == "开源日报"


def test_isaac64_head_decryption_roundtrip_and_url_guard() -> None:
    original = bytearray(b"\x00\x00\x00\x18ftypmp42" + bytes(range(256)) * 800)
    assert len(original) > ENC_HEAD_LEN
    snapshot = bytes(original)

    buf = bytearray(original)
    seed = 148293049582039485
    decrypt_channels_head(buf, decode_key=seed)

    assert buf[:ENC_HEAD_LEN] != snapshot[:ENC_HEAD_LEN]
    assert buf[ENC_HEAD_LEN:] == snapshot[ENC_HEAD_LEN:]

    decrypt_channels_head(buf, decode_key=seed)
    assert bytes(buf) == snapshot

    valid = validate_channels_media_url(
        "https://finder.video.qq.com/251/stodownload",
        url_token="?token=abc",
        decode_key=str(seed),
    )
    assert valid == "https://finder.video.qq.com/251/stodownload?token=abc"

    with pytest.raises(ValidationDomainError):
        validate_channels_media_url("https://attacker.example.com/video.mp4")

    with pytest.raises(ValidationDomainError):
        validate_channels_media_url(
            "https://finder.video.qq.com/v.mp4", decode_key="not-a-number"
        )


def test_douyin_share_url_extraction_and_readable_archive(tmp_path: Path) -> None:
    share_copy = (
        "7.46 复制打开抖音，看看【极客的作品】超实用干货！ https://v.douyin.com/iXyZ987/ 快来！"
    )
    assert extract_douyin_share_url(share_copy) == "https://v.douyin.com/iXyZ987/"
    assert (
        extract_douyin_share_url("https://www.douyin.com/video/7412345678901234567")
        == "https://www.douyin.com/video/7412345678901234567"
    )

    with pytest.raises(ValidationDomainError):
        extract_douyin_share_url("https://www.douyin.com/user/MS4wLjABAAAA")

    name = build_readable_mp4_name(
        "大模型 Agent 记忆设计: 避坑/实战? #AI #Agent",
        author="架构师*老王",
        platform="wechat_channels",
    )
    assert name == "[视频号] 架构师老王 - 大模型 Agent 记忆设计 避坑实战.mp4"
    assert build_readable_mp4_name("CON", platform="upload") == "_CON.mp4"

    src = tmp_path / "source.mp4"
    src.write_bytes(b"\x00\x00\x00\x18ftypmp42_demo_bytes")
    save_dir = tmp_path / "originals"

    first = Path(
        archive_original_video_locally(
            source_file=src,
            save_dir=str(save_dir),
            title="本地归档测试",
            author="测试号",
            platform="douyin",
        )
    )
    second = Path(
        archive_original_video_locally(
            source_file=src,
            save_dir=str(save_dir),
            title="本地归档测试",
            author="测试号",
            platform="douyin",
        )
    )
    assert first.exists() and first.name == "[抖音] 测试号 - 本地归档测试.mp4"
    assert second.exists() and second.name == "[抖音] 测试号 - 本地归档测试 (2).mp4"
    assert first.read_bytes() == second.read_bytes()
