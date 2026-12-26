import asyncio
import json
import mimetypes
import shutil
import uuid
from pathlib import Path
from typing import Any

import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.exceptions import NotFoundError, ValidationDomainError
from app.core.vault import VaultManager
from app.modules.capture.scraper import save_raw_document
from app.modules.capture.service import CaptureService
from app.modules.settings.schemas import RuntimeConfig
from app.modules.settings.service import SettingsService
from app.modules.videos.media_ops import (
    extract_audio_wav,
    format_transcript_markdown,
    generate_thumbnail,
    probe_video_metadata,
    transcribe_audio_file,
)
from app.modules.videos.models import MediaVideo
from app.modules.videos.repository import VideoRepository
from app.modules.videos.schemas import (
    DeleteVideoResponse,
    UpdateVideoRequest,
    VideoDetailResponse,
    VideoIngestResponse,
    VideoItemResponse,
    VideoSegment,
)

logger = structlog.get_logger(__name__)
ALLOWED_VIDEO_EXTS = frozenset({".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi"})


def parse_tags_input(raw_tags: str | None) -> list[str]:
    if not raw_tags:
        return []
    try:
        loaded = json.loads(raw_tags)
        if isinstance(loaded, list):
            return [str(t).strip() for t in loaded if str(t).strip()]
    except ValueError:
        pass
    return [t.strip() for t in raw_tags.replace("，", ",").split(",") if t.strip()]


def _serialize_video_item(
    video: MediaVideo, *, touched_pages: list[str]
) -> VideoItemResponse:
    return VideoItemResponse(
        id=video.id,
        title=video.title,
        filename=video.filename,
        duration_sec=video.duration_sec,
        width=video.width,
        height=video.height,
        is_portrait=video.height > video.width if (video.width > 0 and video.height > 0) else False,
        file_size=video.file_size,
        status=video.status,
        has_thumb=bool(video.thumb_path),
        tags=list(video.tags_json or []),
        notes=video.notes or "",
        raw_path=video.raw_path,
        ingest_job_id=video.ingest_job_id,
        touched_pages=touched_pages,
        error_message=video.error_message,
        transcript_preview=(video.transcript_text or "")[:160],
        created_at=video.created_at.isoformat() if video.created_at else None,
    )


def _serialize_video_detail(
    video: MediaVideo, *, touched_pages: list[str]
) -> VideoDetailResponse:
    base = _serialize_video_item(video, touched_pages=touched_pages)
    segments = [VideoSegment.model_validate(seg) for seg in (video.segments_json or [])]
    return VideoDetailResponse(
        **base.model_dump(),
        transcript_text=video.transcript_text or "",
        segments=segments,
    )


def _resolve_safe_media_file(media_root: Path, rel_path: str) -> Path:
    root = media_root.resolve()
    target = (root / rel_path).resolve()
    try:
        target.relative_to(root)
    except ValueError as exc:
        raise ValidationDomainError(f"非法媒体路径: {rel_path}") from exc
    return target


class VideoService:
    """Domain service owning video records, batch touched-pages lookup, and short-tx pipeline."""

    def __init__(
        self,
        settings_service: SettingsService | None = None,
        capture_service: CaptureService | None = None,
    ) -> None:
        self._settings = settings_service or SettingsService()
        self._capture = capture_service or CaptureService(self._settings)

    async def allocate_upload_destination(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        orig_name: str,
    ) -> tuple[str, Path, Path]:
        ext = Path(orig_name).suffix.lower() or ".mp4"
        if ext not in ALLOWED_VIDEO_EXTS:
            raise ValidationDomainError(f"不支持的视频格式 {ext}，支持 mp4/mov/webm/mkv")
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
        media_root = Path(cfg.media_path).resolve()
        video_id = f"vid_{uuid.uuid4().hex[:12]}"
        target_dir = media_root / "videos" / video_id
        await asyncio.to_thread(target_dir.mkdir, parents=True, exist_ok=True)
        return video_id, media_root, target_dir / f"source{ext}"

    async def register_uploaded_video(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        orig_name: str,
        rel_file_path: str,
        file_size: int,
        title: str | None,
        raw_tags: str | None,
    ) -> VideoItemResponse:
        final_title = (title or "").strip() or Path(orig_name).stem
        video = MediaVideo(
            id=video_id,
            title=final_title,
            filename=orig_name,
            file_path=rel_file_path,
            file_size=file_size,
            status="uploaded",
            tags_json=parse_tags_input(raw_tags),
        )
        async with session_factory() as session:
            await VideoRepository(session).add(video)
            await session.commit()
        return _serialize_video_item(video, touched_pages=[])

    async def list_videos(
        self, session: AsyncSession, *, query: str = "", limit: int = 100
    ) -> list[VideoItemResponse]:
        rows = await VideoRepository(session).list_videos(query=query, limit=limit)
        job_ids = [r.ingest_job_id for r in rows if r.ingest_job_id]
        pages_map = await self._capture.get_touched_pages_map(session, job_ids)
        return [
            _serialize_video_item(
                r, touched_pages=pages_map.get(r.ingest_job_id or "", [])
            )
            for r in rows
        ]

    async def get_video(self, session: AsyncSession, *, video_id: str) -> VideoDetailResponse:
        video = await VideoRepository(session).get_or_raise(video_id)
        pages_map = (
            await self._capture.get_touched_pages_map(session, [video.ingest_job_id])
            if video.ingest_job_id
            else {}
        )
        return _serialize_video_detail(
            video, touched_pages=pages_map.get(video.ingest_job_id or "", [])
        )

    async def update_video(
        self,
        session: AsyncSession,
        *,
        video_id: str,
        payload: UpdateVideoRequest,
    ) -> VideoDetailResponse:
        video = await VideoRepository(session).get_or_raise(video_id)
        if payload.title is not None and payload.title.strip():
            video.title = payload.title.strip()
        if payload.tags is not None:
            video.tags_json = [t.strip() for t in payload.tags if t.strip()]
        if payload.notes is not None:
            video.notes = payload.notes
        await session.commit()
        return await self.get_video(session, video_id=video_id)

    async def delete_video(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
    ) -> DeleteVideoResponse:
        async with session_factory() as session:
            repo = VideoRepository(session)
            video = await repo.get_or_raise(video_id)
            cfg = await self._settings.get_runtime_config(session)
            await repo.delete(video)
            await session.commit()
        media_root = Path(cfg.media_path).resolve()
        vid_dir = _resolve_safe_media_file(media_root, f"videos/{video_id}")
        if vid_dir.exists():
            await asyncio.to_thread(shutil.rmtree, vid_dir, True)
        return DeleteVideoResponse(status="deleted", id=video_id)

    async def mark_retranscribe(
        self, session: AsyncSession, *, video_id: str
    ) -> VideoItemResponse:
        video = await VideoRepository(session).get_or_raise(video_id)
        video.status = "transcribing"
        video.error_message = None
        await session.commit()
        pages_map = (
            await self._capture.get_touched_pages_map(session, [video.ingest_job_id])
            if video.ingest_job_id
            else {}
        )
        return _serialize_video_item(
            video, touched_pages=pages_map.get(video.ingest_job_id or "", [])
        )

    async def enqueue_wiki_ingest(
        self, session: AsyncSession, *, video_id: str
    ) -> VideoIngestResponse:
        video = await VideoRepository(session).get_or_raise(video_id)
        if not video.raw_path:
            raise ValidationDomainError("请先完成语音转写后再沉淀到 Wiki")
        job = await self._capture.create_job_in_session(
            session, raw_path=video.raw_path, title=video.title, source_type="video"
        )
        video.ingest_job_id = job.id
        video.status = "ingesting"
        await session.commit()
        return VideoIngestResponse(job_id=job.id, video_id=video_id, status="ingesting")

    async def run_video_ingest_and_mark(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        job_id: str,
        vault_lock: asyncio.Lock,
    ) -> None:
        await self._capture.run_ingest(session_factory, job_id=job_id, vault_lock=vault_lock)
        async with session_factory() as session:
            status_info = await self._capture.get_job_status(session, job_id=job_id)
            video = await VideoRepository(session).get(video_id)
            if video is None or status_info is None:
                return
            job_status, job_err = status_info
            video.status = "ingested" if job_status == "done" else "transcribed"
            if job_status != "done":
                video.error_message = f"逐字稿已完成，但 Wiki 编译失败: {job_err}"
            await session.commit()

    async def resolve_thumb_path(self, session: AsyncSession, *, video_id: str) -> Path:
        video = await VideoRepository(session).get_or_raise(video_id)
        if not video.thumb_path:
            raise NotFoundError("封面不存在")
        cfg = await self._settings.get_runtime_config(session)
        thumb_file = _resolve_safe_media_file(Path(cfg.media_path), video.thumb_path)
        if not thumb_file.exists():
            raise NotFoundError("封面文件缺失")
        return thumb_file

    async def resolve_stream_file(
        self, session: AsyncSession, *, video_id: str
    ) -> tuple[Path, int, str]:
        video = await VideoRepository(session).get_or_raise(video_id)
        cfg = await self._settings.get_runtime_config(session)
        file_path = _resolve_safe_media_file(Path(cfg.media_path), video.file_path)
        if not file_path.exists():
            raise NotFoundError("视频文件不存在")
        file_size = (await asyncio.to_thread(file_path.stat)).st_size
        content_type = mimetypes.guess_type(str(file_path))[0] or "video/mp4"
        return file_path, file_size, content_type

    async def recover_stranded_videos(self, session: AsyncSession) -> int:
        count = await VideoRepository(session).mark_stranded_videos_failed(
            reason="服务重启导致视频处理中断，请点击重新转写"
        )
        await session.commit()
        return count

    async def process_pipeline(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        auto_ingest: bool,
        vault_lock: asyncio.Lock,
    ) -> None:
        wav_path: Path | None = None
        try:
            video_meta, cfg = await self._load_pipeline_input(session_factory, video_id=video_id)
            if video_meta is None or cfg is None:
                return
            wav_path, job_id = await self._execute_media_and_asr(
                session_factory,
                video_id=video_id,
                video_meta=video_meta,
                cfg=cfg,
                auto_ingest=auto_ingest,
                vault_lock=vault_lock,
            )
            if job_id:
                await self.run_video_ingest_and_mark(
                    session_factory, video_id=video_id, job_id=job_id, vault_lock=vault_lock
                )
        except Exception as exc:
            logger.exception("video_pipeline_failed", video_id=video_id)
            await self._mark_pipeline_failed(session_factory, video_id=video_id, error=str(exc))
        finally:
            if wav_path and wav_path.exists():
                await asyncio.to_thread(wav_path.unlink, True)

    async def _load_pipeline_input(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
    ) -> tuple[dict[str, Any] | None, RuntimeConfig | None]:
        async with session_factory() as session:
            video = await VideoRepository(session).get(video_id)
            if video is None:
                return None, None
            cfg = await self._settings.get_runtime_config(session)
            meta = {"title": video.title, "filename": video.filename, "file_path": video.file_path}
            return meta, cfg

    async def _probe_and_thumbnail(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        media_root: Path,
        video_file: Path,
    ) -> tuple[float, int, int]:
        duration, width, height = await asyncio.to_thread(probe_video_metadata, video_file)
        thumb_file = video_file.parent / "thumb.jpg"
        ok_thumb = await asyncio.to_thread(generate_thumbnail, video_file, thumb_file, duration)
        thumb_rel = thumb_file.relative_to(media_root).as_posix() if ok_thumb else None
        await self._save_probe_metadata(
            session_factory,
            video_id=video_id,
            duration=duration,
            width=width,
            height=height,
            thumb_rel=thumb_rel,
        )
        return duration, width, height

    async def _execute_media_and_asr(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        video_meta: dict[str, Any],
        cfg: RuntimeConfig,
        auto_ingest: bool,
        vault_lock: asyncio.Lock,
    ) -> tuple[Path, str | None]:
        media_root = Path(cfg.media_path).resolve()
        video_file = _resolve_safe_media_file(media_root, video_meta["file_path"])
        duration, width, height = await self._probe_and_thumbnail(
            session_factory, video_id=video_id, media_root=media_root, video_file=video_file
        )
        wav_path = video_file.parent / "audio_tmp.wav"
        await asyncio.to_thread(extract_audio_wav, video_file, wav_path)
        full_text, segments = await transcribe_audio_file(wav_path, cfg=cfg, duration_sec=duration)
        raw_path = await self._write_transcript_raw(
            cfg=cfg,
            video_id=video_id,
            title=video_meta["title"],
            filename=video_meta["filename"],
            duration=duration,
            width=width,
            height=height,
            segments=segments,
            full_text=full_text,
            vault_lock=vault_lock,
        )
        job_id = await self._save_transcript_and_maybe_enqueue(
            session_factory,
            video_id=video_id,
            title=video_meta["title"],
            raw_path=raw_path,
            full_text=full_text,
            segments=segments,
            auto_ingest=auto_ingest,
        )
        return wav_path, job_id

    async def _save_probe_metadata(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        duration: float,
        width: int,
        height: int,
        thumb_rel: str | None,
    ) -> None:
        async with session_factory() as session:
            video = await VideoRepository(session).get(video_id)
            if video is None:
                return
            video.duration_sec = duration
            video.width = width
            video.height = height
            if thumb_rel:
                video.thumb_path = thumb_rel
            video.status = "transcribing"
            video.error_message = None
            await session.commit()

    async def _write_transcript_raw(
        self,
        *,
        cfg: RuntimeConfig,
        video_id: str,
        title: str,
        filename: str,
        duration: float,
        width: int,
        height: int,
        segments: list[dict[str, Any]],
        full_text: str,
        vault_lock: asyncio.Lock,
    ) -> str:
        content = format_transcript_markdown(
            video_id=video_id,
            title=title,
            filename=filename,
            duration_sec=duration,
            width=width,
            height=height,
            segments=segments,
            full_text=full_text,
        )
        vault = VaultManager(cfg.vault_path)
        async with vault_lock:
            await vault.ensure_initialized_async()
            _, raw_path = await asyncio.to_thread(
                save_raw_document, vault, title=title, content=content, source_type="video"
            )
        return raw_path

    async def _save_transcript_and_maybe_enqueue(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        title: str,
        raw_path: str,
        full_text: str,
        segments: list[dict[str, Any]],
        auto_ingest: bool,
    ) -> str | None:
        async with session_factory() as session:
            video = await VideoRepository(session).get(video_id)
            if video is None:
                return None
            video.transcript_text = full_text
            video.segments_json = segments
            video.raw_path = raw_path
            video.status = "transcribed"
            job_id: str | None = None
            if auto_ingest and full_text.strip():
                job = await self._capture.create_job_in_session(
                    session, raw_path=raw_path, title=title, source_type="video"
                )
                video.ingest_job_id = job.id
                video.status = "ingesting"
                job_id = job.id
            await session.commit()
            return job_id

    async def _mark_pipeline_failed(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        error: str,
    ) -> None:
        async with session_factory() as session:
            video = await VideoRepository(session).get(video_id)
            if video is not None:
                video.status = "failed"
                video.error_message = error
                await session.commit()
