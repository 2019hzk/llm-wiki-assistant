"""Integration tests for static local Longxiaocheng welcome voice and custom BGM."""

from pathlib import Path

import httpx

FAKE_MP3_BYTES = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\xff\xfb\x90\x00" * 320


async def test_welcome_guide_static_audio_and_custom_bgm(
    api_client: httpx.AsyncClient,
) -> None:
    resp = await api_client.get("/api/v1/voice/welcome?period=morning")
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["period"] == "morning"
    assert data["greeting"] == "荒 · 完美世界"
    assert data["script_text"] == "荒，欢迎来到完美世界。"
    assert data["voice_id"] == "longxiaocheng_v2"
    assert data["voice_label"] == "龙小诚"
    assert data["audio_url"] == "/audio/welcome-huang.mp3"
    assert data["voice_guide_enabled"] is True
    assert data["bgm_enabled"] is True
    assert data["bgm_url"] is None
    assert len(data["voices"]) == 1

    bad_period = await api_client.get("/api/v1/voice/welcome?period=invalid")
    assert bad_period.status_code == 400
    assert bad_period.json()["code"] == "INVALID_INPUT"

    # Static audio endpoint serves local baked file without cloud TTS calls
    static_audio = await api_client.get("/api/v1/voice/welcome/audio?period=morning")
    assert static_audio.status_code == 200
    assert static_audio.headers["content-type"].startswith("audio/mpeg")
    assert len(static_audio.content) > 1024

    # Custom BGM upload / fetch / delete lifecycle
    missing_bgm = await api_client.get("/api/v1/voice/welcome/bgm")
    assert missing_bgm.status_code == 404

    upload_bgm = await api_client.post(
        "/api/v1/voice/welcome/bgm",
        files={"file": ("perfect_world_ost.mp3", FAKE_MP3_BYTES, "audio/mpeg")},
    )
    assert upload_bgm.status_code == 200, upload_bgm.text
    assert upload_bgm.json()["has_custom_bgm"] is True
    assert upload_bgm.json()["bgm_url"].startswith("/api/v1/voice/welcome/bgm")

    ok_bgm = await api_client.get("/api/v1/voice/welcome/bgm")
    assert ok_bgm.status_code == 200
    assert ok_bgm.content == FAKE_MP3_BYTES

    del_bgm = await api_client.delete("/api/v1/voice/welcome/bgm")
    assert del_bgm.status_code == 200
    assert del_bgm.json()["has_custom_bgm"] is False

    after_del = await api_client.get("/api/v1/voice/welcome/bgm")
    assert after_del.status_code == 404
    assert Path(
        r"D:\develop\develop\workspace\coding\llm-wiki-assistant\frontend\public\audio\welcome-huang.mp3"
    ).is_file()
