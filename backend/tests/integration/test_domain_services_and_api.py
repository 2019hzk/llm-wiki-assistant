import asyncio
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
import respx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.modules.capture.models import IngestJob
from app.modules.capture.schemas import CaptureNoteRequest, CaptureUrlRequest
from app.modules.capture.service import CaptureService
from app.modules.conversations.service import ConversationService
from app.modules.history.service import HistoryService
from app.modules.lint.service import LintService
from app.modules.settings.repository import SettingsRepository
from app.modules.videos import router as videos_router_mod
from app.modules.videos.models import MediaVideo
from app.modules.videos.service import VideoService
from app.modules.wiki.schemas import UpdateWikiPageRequest
from app.modules.wiki.service import WikiService


def _assert_error_envelope(resp: httpx.Response, *, expected_status: int) -> dict:
    assert resp.status_code == expected_status, resp.text
    body = resp.json()
    assert set(body.keys()) >= {"code", "message", "detail"}
    assert isinstance(body["code"], str) and body["code"]
    assert isinstance(body["message"], str) and body["message"]
    return body


async def test_health_probes_and_error_envelopes(api_client: httpx.AsyncClient) -> None:
    live = await api_client.get("/health/live")
    assert live.status_code == 200
    assert live.json()["status"] == "ok"

    ready = await api_client.get("/health/ready")
    assert ready.status_code == 200
    assert ready.json()["database"]["ok"] is True

    # 422 FastAPI RequestValidationError -> unified {"code", "message", "detail"}
    bad_url = await api_client.post("/api/v1/capture/url", json={"url": "not-a-url"})
    err_422 = _assert_error_envelope(bad_url, expected_status=422)
    assert err_422["code"] == "VALIDATION_ERROR"

    # 404 NotFoundError -> unified {"code", "message", "detail"}
    missing_job = await api_client.get("/api/v1/jobs/job_does_not_exist")
    err_404 = _assert_error_envelope(missing_job, expected_status=404)
    assert err_404["code"] == "NOT_FOUND"

    # 404 Starlette HTTPException -> also unified {"code", "message", "detail"}
    unknown_route = await api_client.get("/api/v1/nonexistent-route")
    err_http_404 = _assert_error_envelope(unknown_route, expected_status=404)
    assert err_http_404["code"] == "HTTP_404"

    missing_conv = await api_client.get(f"/api/v1/conversations/{uuid4()}")
    _assert_error_envelope(missing_conv, expected_status=404)

    # 400 ValidationDomainError: raw/ is strictly read-only
    raw_write = await api_client.put(
        "/api/v1/wiki/page",
        json={"path": "raw/forbidden.md", "content": "hack"},
    )
    err_raw = _assert_error_envelope(raw_write, expected_status=400)
    assert err_raw["code"] == "INVALID_INPUT"
    assert "只读" in err_raw["message"]


async def test_serial_savepoint_rollback_isolation(db_session: AsyncSession) -> None:
    """Verify SAVEPOINT fixture supports commit() inside service and rolls back cleanly."""
    job = await CaptureService().create_job_in_session(
        db_session, raw_path="raw/savepoint.md", title="Savepoint Note", source_type="note"
    )
    await SettingsRepository(db_session).upsert("savepoint_probe", {"ok": True})
    conv = await ConversationService().create_conversation(db_session, title="Savepoint Conv")

    assert job.status == "pending"
    assert conv.title == "Savepoint Conv"

    fetched = await db_session.scalar(select(IngestJob).where(IngestJob.id == job.id))
    assert fetched is not None


async def test_savepoint_previous_test_left_zero_rows(db_session: AsyncSession) -> None:
    """Confirms the prior test's SAVEPOINT transaction was fully rolled back."""
    jobs = (await db_session.scalars(select(IngestJob))).all()
    assert jobs == []


async def test_capture_note_and_url_with_respx(
    concurrent_session_factory: async_sessionmaker[AsyncSession],
    isolated_env: tuple[Path, Path, asyncio.Lock],
) -> None:
    vault_dir, _, vault_lock = isolated_env
    service = CaptureService()

    # 1. Capture note
    note_job = await service.capture_note(
        concurrent_session_factory,
        payload=CaptureNoteRequest(
            title="向量检索笔记",
            content="pgvector 支持 HNSW 索引与余弦距离。",
        ),
        vault_lock=vault_lock,
    )
    assert note_job.status == "pending"
    assert note_job.raw_path.startswith("raw/")
    assert (vault_dir / note_job.raw_path).exists()

    # 2. Capture URL via respx mock (zero real network)
    html_body = (
        "<html><head><title>AsyncPG 最佳实践</title></head>"
        "<body><article><h1>AsyncPG 最佳实践</h1>"
        "<p>使用短事务与连接池避免长连接耗尽，严禁持库等待大模型响应。</p>"
        "</article></body></html>"
    )
    with respx.mock(assert_all_called=True) as mock_http:
        mock_http.get("https://example.test/asyncpg").mock(
            return_value=httpx.Response(200, text=html_body, headers={"Content-Type": "text/html"})
        )
        url_job = await service.capture_url(
            concurrent_session_factory,
            payload=CaptureUrlRequest(url="https://example.test/asyncpg", note="重点复习"),  # type: ignore[arg-type]
            vault_lock=vault_lock,
        )
    assert url_job.source_type == "url"
    saved_raw = (vault_dir / url_job.raw_path).read_text(encoding="utf-8")
    assert "重点复习" in saved_raw
    assert "短事务" in saved_raw


async def test_wiki_graph_history_revert_and_lint(
    concurrent_session_factory: async_sessionmaker[AsyncSession],
    isolated_env: tuple[Path, Path, asyncio.Lock],
) -> None:
    vault_dir, _, vault_lock = isolated_env
    wiki_svc = WikiService()
    history_svc = HistoryService()
    lint_svc = LintService()

    # Create page 1 (grounded, links to page 2)
    res1 = await wiki_svc.update_page(
        concurrent_session_factory,
        payload=UpdateWikiPageRequest(
            path="concepts/rag.md",
            content=(
                "---\ntitle: RAG 架构\ncategory: concepts\nsummary: 检索增强生成\n"
                "sources:\n  - raw/note1.md\n---\n\n"
                "参考 [[entities/pgvector|pgvector]] 与 [[concepts/missing-page|缺失页]]。\n"
            ),
            commit_message="feat: add rag concept",
        ),
        vault_lock=vault_lock,
    )
    assert res1.commit_hash

    # Create page 2 (ungrounded orphan candidate, linked from page 1 so not orphan)
    await wiki_svc.update_page(
        concurrent_session_factory,
        payload=UpdateWikiPageRequest(
            path="entities/pgvector.md",
            content=(
                "---\ntitle: pgvector\ncategory: entities\n"
                "summary: Postgres 向量插件\n---\n\n支持余弦检索。\n"
            ),
            commit_message="feat: add pgvector entity",
        ),
        vault_lock=vault_lock,
    )

    # Create page 3 (true orphan + ungrounded)
    res3 = await wiki_svc.update_page(
        concurrent_session_factory,
        payload=UpdateWikiPageRequest(
            path="topics/island.md",
            content=(
                "---\ntitle: 孤岛主题\ncategory: topics\n"
                "summary: 无外链无反链\n---\n\n独立页面。\n"
            ),
            commit_message="feat: add island topic",
        ),
        vault_lock=vault_lock,
    )
    assert res3.commit_hash

    async with concurrent_session_factory() as session:
        # Backlinks & search & graph
        detail = await wiki_svc.get_page(session, path="entities/pgvector.md")
        assert [b.path for b in detail.backlinks] == ["concepts/rag.md"]

        search_res = await wiki_svc.search(session, query="余弦检索")
        assert [hit.path for hit in search_res.results] == ["entities/pgvector.md"]

        graph = await wiki_svc.get_graph(session)
        assert len(graph.nodes) == 3
        assert len(graph.links) == 1
        assert graph.links[0].source == "concepts/rag.md"
        assert graph.links[0].target == "entities/pgvector.md"

    # Lint structural scan & persistence into lint_reports
    report = await lint_svc.run_lint(concurrent_session_factory, use_ai=False, persist=True)
    assert report.total_pages == 3
    assert [p.path for p in report.orphan_pages] == ["topics/island.md"]
    assert [(b.source, b.missing_target) for b in report.broken_links] == [
        ("concepts/rag.md", "concepts/missing-page.md")
    ]
    assert {p.path for p in report.ungrounded_pages} == {"entities/pgvector.md", "topics/island.md"}

    async with concurrent_session_factory() as session:
        history = await lint_svc.list_history(session)
        assert len(history) == 1
        assert history[0].health_score == report.health_score

    # Git history inspection & revert of res3 removes topics/island.md and resyncs PG
    commits = await history_svc.list_commits(concurrent_session_factory, limit=10)
    assert any(c.hash == res3.commit_hash for c in commits)

    diff_detail = await history_svc.get_commit_diff(
        concurrent_session_factory, commit_hash=res3.commit_hash
    )
    assert "island.md" in diff_detail.diff

    revert_res = await history_svc.revert_commit(
        concurrent_session_factory, commit_hash=res3.commit_hash, vault_lock=vault_lock
    )
    assert revert_res.status == "reverted"
    assert not (vault_dir / "wiki" / "topics" / "island.md").exists()

    async with concurrent_session_factory() as session:
        tree = await wiki_svc.get_tree(session)
        assert tree.total_pages == 2


async def test_videos_upload_batch_touched_pages_and_zombie_recovery(
    api_client: httpx.AsyncClient,
    concurrent_session_factory: async_sessionmaker[AsyncSession],
    isolated_env: tuple[Path, Path, asyncio.Lock],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, media_dir, _ = isolated_env

    # Prevent real background ffmpeg/ASR from firing during upload API test
    async def _noop_pipeline(*args: object, **kwargs: object) -> None:
        return None

    monkeypatch.setattr(videos_router_mod._service, "process_pipeline", _noop_pipeline)

    # Unsupported extension -> unified 400 INVALID_INPUT error envelope
    bad_upload = await api_client.post(
        "/api/v1/videos/upload",
        files={"file": ("malware.exe", b"MZ...", "application/octet-stream")},
    )
    err_vid = _assert_error_envelope(bad_upload, expected_status=400)
    assert err_vid["code"] == "INVALID_INPUT"

    # Valid mp4 upload
    ok_upload = await api_client.post(
        "/api/v1/videos/upload",
        files={"file": ("demo_clip.mp4", b"\x00\x00\x00\x18ftypmp42", "video/mp4")},
        data={"title": "RAG 实战录像", "tags": "RAG,实战", "auto_ingest": "false"},
    )
    assert ok_upload.status_code == 200, ok_upload.text
    uploaded = ok_upload.json()
    vid_id = uploaded["id"]
    assert uploaded["title"] == "RAG 实战录像"
    assert uploaded["tags"] == ["RAG", "实战"]
    assert (media_dir / "videos" / vid_id / "source.mp4").exists()

    # Link a completed IngestJob and verify GET /api/v1/videos batch-maps touched_pages
    async with concurrent_session_factory() as session:
        job = IngestJob(
            id="job_vid_linked",
            raw_path="raw/vid_transcript.md",
            title="RAG 实战录像",
            source_type="video",
            status="done",
            touched_pages=["concepts/rag.md"],
        )
        session.add(job)
        video = await session.get(MediaVideo, vid_id)
        assert video is not None
        video.ingest_job_id = job.id
        video.status = "transcribing"
        # Also seed a stranded compiling job for zombie recovery check
        session.add(
            IngestJob(
                id="job_stranded",
                raw_path="raw/stranded.md",
                title="Stranded",
                source_type="note",
                status="compiling",
            )
        )
        await session.commit()

    list_resp = await api_client.get("/api/v1/videos")
    assert list_resp.status_code == 200
    items = list_resp.json()
    assert len(items) == 1
    assert items[0]["touched_pages"] == ["concepts/rag.md"]

    # Zombie task recovery resets compiling jobs & transcribing videos to failed
    async with concurrent_session_factory() as session:
        jobs_reset = await CaptureService().recover_stranded_jobs(session)
        vids_reset = await VideoService().recover_stranded_videos(session)
    assert jobs_reset == 1
    assert vids_reset == 1

    # Delete video cleans up DB row and disk directory
    del_resp = await api_client.delete(f"/api/v1/videos/{vid_id}")
    assert del_resp.status_code == 200
    assert not (media_dir / "videos" / vid_id).exists()
