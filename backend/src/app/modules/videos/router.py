import asyncio
import shutil
from collections.abc import Iterator
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, File, Form, Query, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse

from app.api.deps import DbSession, SessionFactory, VaultWriteLock
from app.core.exceptions import ValidationDomainError
from app.modules.videos.schemas import (
    DeleteVideoResponse,
    ImportDouyinVideoRequest,
    ImportWechatVideoRequest,
    OpenVideoFolderRequest,
    OpenVideoFolderResponse,
    UpdateVideoRequest,
    VideoDetailResponse,
    VideoIngestResponse,
    VideoItemResponse,
    WechatCandidateListResponse,
)
from app.modules.videos.service import VideoService

router = APIRouter(tags=["videos"])
_service = VideoService()


async def _write_upload_chunks(upload: UploadFile, target: Path) -> int:
    file_size = 0
    with target.open("wb") as handle:
        while True:
            chunk = await upload.read(1024 * 1024)
            if not chunk:
                break
            await asyncio.to_thread(handle.write, chunk)
            file_size += len(chunk)
    return file_size


def _iter_file_range(file_path: Path, *, start: int, chunk_size: int) -> Iterator[bytes]:
    with file_path.open("rb") as handle:
        handle.seek(start)
        remaining = chunk_size
        while remaining > 0:
            data = handle.read(min(65536, remaining))
            if not data:
                break
            remaining -= len(data)
            yield data


def _parse_byte_range(range_header: str, file_size: int) -> tuple[int, int]:
    range_spec = range_header.replace("bytes=", "").split(",")[0].strip()
    start_str, _, end_str = range_spec.partition("-")
    start = int(start_str) if start_str else 0
    default_end = min(start + 2 * 1024 * 1024 - 1, file_size - 1)
    end = int(end_str) if end_str else default_end
    return max(0, start), min(end, file_size - 1)


@router.get("/videos/wechat/candidates", response_model=WechatCandidateListResponse)
async def list_wechat_candidates(
    session_factory: SessionFactory,
) -> WechatCandidateListResponse:
    return await _service.list_wechat_candidates(session_factory)


@router.post("/videos/import/wechat", response_model=VideoItemResponse)
async def import_wechat_video(
    req: ImportWechatVideoRequest,
    background_tasks: BackgroundTasks,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> VideoItemResponse:
    item, should_start = await _service.prepare_wechat_import(session_factory, payload=req)
    if should_start:
        background_tasks.add_task(
            _service.run_wechat_import_pipeline,
            session_factory,
            video_id=item.id,
            payload=req,
            vault_lock=vault_lock,
        )
    return item


@router.post("/videos/import/douyin", response_model=VideoItemResponse)
async def import_douyin_video(
    req: ImportDouyinVideoRequest,
    background_tasks: BackgroundTasks,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> VideoItemResponse:
    item, should_start = await _service.prepare_douyin_import(session_factory, payload=req)
    if should_start:
        background_tasks.add_task(
            _service.run_douyin_import_pipeline,
            session_factory,
            video_id=item.id,
            payload=req,
            vault_lock=vault_lock,
        )
    return item


@router.post("/videos/open-folder", response_model=OpenVideoFolderResponse)
async def open_video_folder(
    req: OpenVideoFolderRequest,
    session_factory: SessionFactory,
) -> OpenVideoFolderResponse:
    return await _service.open_local_folder(session_factory, video_id=req.video_id)


@router.post("/videos/upload", response_model=VideoItemResponse)
async def upload_video(
    background_tasks: BackgroundTasks,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    tags: str | None = Form(default=None),
    auto_transcribe: bool = Form(default=True),
    auto_ingest: bool = Form(default=True),
) -> VideoItemResponse:
    orig_name = file.filename or "video.mp4"
    video_id, media_root, target_file = await _service.allocate_upload_destination(
        session_factory, orig_name=orig_name
    )
    file_size = await _write_upload_chunks(file, target_file)
    if file_size == 0:
        await asyncio.to_thread(shutil.rmtree, target_file.parent, True)
        raise ValidationDomainError("上传的视频文件为空")

    item = await _service.register_uploaded_video(
        session_factory,
        video_id=video_id,
        orig_name=orig_name,
        rel_file_path=target_file.relative_to(media_root).as_posix(),
        file_size=file_size,
        title=title,
        raw_tags=tags,
    )
    if auto_transcribe:
        background_tasks.add_task(
            _service.process_pipeline,
            session_factory,
            video_id=video_id,
            auto_ingest=auto_ingest,
            vault_lock=vault_lock,
        )
    else:
        background_tasks.add_task(
            _service.probe_uploaded_only,
            session_factory,
            video_id=video_id,
        )
    return item


@router.get("/videos", response_model=list[VideoItemResponse])
async def list_videos(
    session: DbSession,
    q: str = Query("", description="Search title, author, or spoken transcript"),
) -> list[VideoItemResponse]:
    return await _service.list_videos(session, query=q)


@router.get("/videos/{video_id}", response_model=VideoDetailResponse)
async def get_video(video_id: str, session: DbSession) -> VideoDetailResponse:
    return await _service.get_video(session, video_id=video_id)


@router.put("/videos/{video_id}", response_model=VideoDetailResponse)
async def update_video(
    video_id: str,
    req: UpdateVideoRequest,
    session: DbSession,
) -> VideoDetailResponse:
    return await _service.update_video(session, video_id=video_id, payload=req)


@router.delete("/videos/{video_id}", response_model=DeleteVideoResponse)
async def delete_video(
    video_id: str,
    session_factory: SessionFactory,
) -> DeleteVideoResponse:
    return await _service.delete_video(session_factory, video_id=video_id)


@router.post("/videos/{video_id}/retranscribe", response_model=VideoItemResponse)
async def retranscribe_video(
    video_id: str,
    background_tasks: BackgroundTasks,
    session: DbSession,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
    auto_ingest: bool = Query(default=False),
) -> VideoItemResponse:
    item = await _service.mark_retranscribe(session, video_id=video_id)
    background_tasks.add_task(
        _service.process_pipeline,
        session_factory,
        video_id=video_id,
        auto_ingest=auto_ingest,
        vault_lock=vault_lock,
    )
    return item


@router.post("/videos/{video_id}/ingest", response_model=VideoIngestResponse)
async def ingest_video_to_wiki(
    video_id: str,
    background_tasks: BackgroundTasks,
    session: DbSession,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> VideoIngestResponse:
    res = await _service.enqueue_wiki_ingest(session, video_id=video_id)
    background_tasks.add_task(
        _service.run_video_ingest_and_mark,
        session_factory,
        video_id=video_id,
        job_id=res.job_id,
        vault_lock=vault_lock,
    )
    return res


@router.get("/videos/{video_id}/thumb")
async def get_video_thumb(video_id: str, session: DbSession) -> FileResponse:
    thumb_file = await _service.resolve_thumb_path(session, video_id=video_id)
    return FileResponse(thumb_file, media_type="image/jpeg")


@router.get("/videos/{video_id}/download")
async def download_video_file(video_id: str, session: DbSession) -> FileResponse:
    file_path, dl_name, content_type = await _service.resolve_download_file(
        session, video_id=video_id
    )
    return FileResponse(file_path, media_type=content_type, filename=dl_name)


@router.get("/videos/{video_id}/stream", response_model=None)
async def stream_video(
    video_id: str,
    request: Request,
    session: DbSession,
) -> StreamingResponse | FileResponse:
    file_path, file_size, content_type = await _service.resolve_stream_file(
        session, video_id=video_id
    )
    range_header = request.headers.get("range")
    if not range_header:
        return FileResponse(file_path, media_type=content_type, headers={"Accept-Ranges": "bytes"})

    start, end = _parse_byte_range(range_header, file_size)
    chunk_size = end - start + 1
    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Accept-Ranges": "bytes",
        "Content-Length": str(chunk_size),
    }
    return StreamingResponse(
        _iter_file_range(file_path, start=start, chunk_size=chunk_size),
        status_code=206,
        headers=headers,
        media_type=content_type,
    )
