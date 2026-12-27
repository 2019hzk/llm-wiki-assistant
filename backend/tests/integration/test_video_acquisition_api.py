"""Integration tests for WeChat Channels & Douyin acquisition API and local MP4 archiving."""

import json
from pathlib import Path

import httpx
import pytest

from app.modules.videos import service as video_service_mod
from app.modules.videos.douyin_downloader import DouyinDownloadResult

FAKE_MP4_BYTES = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom_test_payload"


def _write_snappy_literal(payload: bytes) -> bytes:
    n = len(payload)
    varint = bytearray()
    rem = n
    while rem >= 0x80:
        varint.append((rem & 0x7F) | 0x80)
        rem >>= 7
    varint.append(rem)
    clen = n - 1
    header = bytes([clen << 2]) if clen < 60 else bytes([61 << 2]) + clen.to_bytes(2, "little")
    return bytes(varint) + header + payload


async def test_wechat_candidates_import_local_archive_and_download(
    api_client: httpx.AsyncClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    appdata = tmp_path / "appdata"
    monkeypatch.setenv("APPDATA", str(appdata))
    blob_dir = (
        appdata
        / "Tencent"
        / "xwechat"
        / "radium"
        / "web"
        / "profiles"
        / "multitab_int"
        / "IndexedDB"
        / "weixin_xworker_0.indexeddb.blob"
        / "1"
        / "00"
    )
    blob_dir.mkdir(parents=True)

    feed = {
        "k1": {
            "feedId": "wx_feed_88",
            "createTime": 1766810000000,
            "data": {
                "object": {
                    "id": "wx_obj_88",
                    "contact": {"nickname": "架构师老王"},
                    "objectDesc": {
                        "description": "AI Agent 架构实战指南 #Agent",
                        "mediaType": 4,
                        "media": [
                            {
                                "url": "https://finder.video.qq.com/251/20302/stodownload?encfilekey=wx_int_key_88",
                                "urlToken": "&token=wx88",
                                "decodeKey": "5566778899",
                            }
                        ],
                    },
                }
            },
        }
    }
    encoded = _write_snappy_literal(json.dumps(feed, ensure_ascii=False).encode("utf-16-le"))
    (blob_dir / "0a").write_bytes(b"\xff\x11\x02" + encoded)

    custom_save_dir = (tmp_path / "custom_originals").resolve()
    put_cfg = await api_client.put(
        "/api/v1/settings",
        json={"video_save_dir": custom_save_dir.as_posix()},
    )
    assert put_cfg.status_code == 200, put_cfg.text
    assert put_cfg.json()["video_save_dir"] == custom_save_dir.as_posix()

    cand_resp = await api_client.get("/api/v1/videos/wechat/candidates")
    assert cand_resp.status_code == 200, cand_resp.text
    cand_data = cand_resp.json()
    assert cand_data["profiles_found"] is True
    assert cand_data["video_save_dir"] == custom_save_dir.as_posix()
    assert len(cand_data["items"]) == 1
    cand = cand_data["items"][0]
    assert cand["author"] == "架构师老王"
    assert cand["already_imported"] is False

    download_calls = 0

    def _stub_channels_download(
        *, url: str, url_token: str, decode_key: str, dest_path: Path
    ) -> int:
        nonlocal download_calls
        download_calls += 1
        assert "wx_int_key_88" in url
        assert url_token == "&token=wx88"
        assert decode_key == "5566778899"
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        dest_path.write_bytes(FAKE_MP4_BYTES)
        return len(FAKE_MP4_BYTES)

    monkeypatch.setattr(
        video_service_mod, "download_and_decrypt_channels_video", _stub_channels_download
    )
    monkeypatch.setattr(
        video_service_mod, "probe_video_metadata", lambda _p: (42.5, 1080, 1920)
    )
    monkeypatch.setattr(video_service_mod, "generate_thumbnail", lambda *_a: False)

    imp_resp = await api_client.post(
        "/api/v1/videos/import/wechat",
        json={
            "external_id": cand["external_id"],
            "title": cand["full_description"],
            "author": cand["author"],
            "url": cand["url"],
            "url_token": cand["url_token"],
            "decode_key": cand["decode_key"],
            "auto_transcribe": False,
            "auto_ingest": False,
        },
    )
    assert imp_resp.status_code == 200, imp_resp.text
    created = imp_resp.json()
    vid_id = created["id"]
    assert download_calls == 1

    detail_resp = await api_client.get(f"/api/v1/videos/{vid_id}")
    assert detail_resp.status_code == 200
    detail = detail_resp.json()
    assert detail["status"] == "uploaded"
    assert detail["source_platform"] == "wechat_channels"
    assert detail["source_author"] == "架构师老王"
    assert detail["is_portrait"] is True
    assert detail["local_archive_path"] is not None

    archived_file = Path(detail["local_archive_path"])
    assert archived_file.exists()
    assert archived_file.parent == custom_save_dir
    assert archived_file.name == "[视频号] 架构师老王 - AI Agent 架构实战指南.mp4"
    assert archived_file.read_bytes() == FAKE_MP4_BYTES

    # Second import of same external_id is idempotent (no duplicate download)
    dup_resp = await api_client.post(
        "/api/v1/videos/import/wechat",
        json={
            "external_id": cand["external_id"],
            "title": cand["full_description"],
            "author": cand["author"],
            "url": cand["url"],
            "url_token": cand["url_token"],
            "decode_key": cand["decode_key"],
            "auto_transcribe": False,
            "auto_ingest": False,
        },
    )
    assert dup_resp.status_code == 200
    assert dup_resp.json()["id"] == vid_id
    assert download_calls == 1

    # Candidate list now reflects already_imported = True
    cand_after = (await api_client.get("/api/v1/videos/wechat/candidates")).json()
    assert cand_after["items"][0]["already_imported"] is True
    assert cand_after["items"][0]["imported_video_id"] == vid_id

    # Browser download endpoint returns readable MP4 content
    dl_resp = await api_client.get(f"/api/v1/videos/{vid_id}/download")
    assert dl_resp.status_code == 200
    assert dl_resp.content == FAKE_MP4_BYTES


async def test_douyin_import_pipeline_and_domain_errors(
    api_client: httpx.AsyncClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bad_resp = await api_client.post(
        "/api/v1/videos/import/douyin",
        json={"text": "https://example.com/not-douyin"},
    )
    assert bad_resp.status_code == 400
    assert bad_resp.json()["code"] == "INVALID_INPUT"

    custom_save_dir = (tmp_path / "douyin_originals").resolve()
    await api_client.put(
        "/api/v1/settings",
        json={"video_save_dir": custom_save_dir.as_posix()},
    )

    def _stub_douyin_download(*, share_text: str, target_file: Path) -> DouyinDownloadResult:
        assert "v.douyin.com" in share_text
        target_file.parent.mkdir(parents=True, exist_ok=True)
        target_file.write_bytes(FAKE_MP4_BYTES)
        return DouyinDownloadResult(
            external_id="dy_7488990011",
            title="深入浅出 pgvector 向量检索 #数据库",
            author="极客笔记",
            source_url="https://v.douyin.com/iTest99/",
            file_path=target_file,
            file_size=len(FAKE_MP4_BYTES),
        )

    monkeypatch.setattr(video_service_mod, "download_douyin_video", _stub_douyin_download)
    monkeypatch.setattr(
        video_service_mod, "probe_video_metadata", lambda _p: (18.0, 1920, 1080)
    )
    monkeypatch.setattr(video_service_mod, "generate_thumbnail", lambda *_a: False)

    ok_resp = await api_client.post(
        "/api/v1/videos/import/douyin",
        json={
            "text": "2.89 复制打开抖音 https://v.douyin.com/iTest99/",
            "auto_transcribe": False,
            "auto_ingest": False,
        },
    )
    assert ok_resp.status_code == 200, ok_resp.text
    vid_id = ok_resp.json()["id"]

    detail = (await api_client.get(f"/api/v1/videos/{vid_id}")).json()
    assert detail["status"] == "uploaded"
    assert detail["source_platform"] == "douyin"
    assert detail["source_author"] == "极客笔记"
    assert detail["title"] == "深入浅出 pgvector 向量检索 #数据库"
    archived = Path(detail["local_archive_path"])
    assert archived.exists()
    assert archived.name == "[抖音] 极客笔记 - 深入浅出 pgvector 向量检索.mp4"
