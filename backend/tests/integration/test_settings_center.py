from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
import respx

from app.agents.shared import llm_client
from app.modules.settings import operations

BASE = "/api/v1/settings"


async def test_partial_saves_do_not_reinitialize_storage_or_reuse_keys(
    api_client: httpx.AsyncClient,
) -> None:
    original = (await api_client.get(BASE)).json()
    result = await api_client.put(BASE, json={"sky_theme": "night", "bgm_enabled": False})
    assert result.status_code == 200
    assert result.json()["llm_plan_model"] == original["llm_plan_model"]
    assert result.json()["llm_api_key_masked"] == original["llm_api_key_masked"]
    assert not Path(original["video_save_dir"]).exists()

    changed = await api_client.put(BASE, json={"llm_base_url": "https://new.example/v1"})
    assert changed.status_code == 400
    saved = (await api_client.get(BASE)).json()
    assert saved["llm_base_url"] == original["llm_base_url"]
    assert saved["sky_theme"] == "night" and saved["bgm_enabled"] is False
    assert saved["version"]


async def test_storage_usage_and_open_only_configured_folders(
    api_client: httpx.AsyncClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    folder = tmp_path / "videos"
    result = await api_client.put(BASE, json={"video_save_dir": folder.as_posix()})
    assert result.status_code == 200
    (folder / "demo.mp4").write_bytes(b"demo")
    stats = (await api_client.get(f"{BASE}/storage")).json()
    assert stats["videos"]["size_bytes"] == 4
    assert stats["vault"]["size_bytes"] > 0
    assert stats["videos"]["total_bytes"] >= stats["videos"]["free_bytes"] > 0
    opened: list[Path] = []
    monkeypatch.setattr(
        operations, "reveal_in_windows_explorer", lambda target, **_: opened.append(target)
    )
    assert (await api_client.post(f"{BASE}/open/videos")).status_code == 204
    assert opened == [folder]
    assert (await api_client.post(f"{BASE}/open/other")).status_code == 422
    assert (await api_client.put(BASE, json={"vault_path": folder.as_posix()})).status_code == 400
    assert not (folder / "wiki").exists()


async def test_connection_checks_use_saved_models_and_no_personal_media(
    api_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    endpoint = "https://stub.llm.local/v1"
    response = await api_client.put(
        BASE,
        json={
            "llm_plan_model": "test-chat",
            "llm_compile_model": "test-chat",
            "asr_base_url": endpoint,
            "asr_provider": "openai_compat",
            "asr_api_key": "test-voice",
        },
    )
    assert response.status_code == 200
    # Mock the SDK boundary: newer OpenAI clients use httpx2, outside respx.
    client = MagicMock()
    client.__aenter__.return_value = client
    create = AsyncMock(return_value=SimpleNamespace(choices=[object()]))
    client.chat.completions.create = create
    monkeypatch.setattr(llm_client, "build_openai_client", lambda cfg, **kw: client)
    async with respx.mock() as mock:
        voice = mock.post(f"{endpoint}/audio/transcriptions").respond(json={"text": ""})
        assert (await api_client.post(f"{BASE}/test/llm")).json()["ok"] is True
        create.assert_awaited_once_with(
            model="test-chat", messages=[{"role": "user", "content": "Reply OK."}], max_tokens=16
        )
        assert (await api_client.post(f"{BASE}/test/asr")).json()["ok"] is True
        assert b"RIFF" in voice.calls.last.request.content
        create.side_effect = RuntimeError("private error from provider")
        failure = await api_client.post(f"{BASE}/test/llm")
        assert failure.json()["ok"] is False
        assert "private error" not in failure.text
