import asyncio
import json
import mimetypes
import shutil
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.exceptions import ConflictError, NotFoundError, ValidationDomainError
from app.core.vault import VaultManager
from app.modules.capture.scraper import save_raw_document
from app.modules.capture.service import CaptureService
from app.modules.settings.schemas import RuntimeConfig
from app.modules.settings.service import SettingsService
from app.modules.videos.archive_ops import (
    archive_original_video_locally,
    build_readable_mp4_name,
    reveal_in_windows_explorer,
)
from app.modules.videos.channels_cache import WechatRawCandidate, scan_wechat_candidates
from app.modules.videos.channels_downloader import (
    download_and_decrypt_channels_video,
    validate_channels_media_url,
)
from app.modules.videos.douyin_downloader import (
    compute_douyin_url_external_id,
    download_douyin_video,
    extract_douyin_share_url,
)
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
    ImportDouyinVideoRequest,
    ImportWechatVideoRequest,
    OpenVideoFolderResponse,
    UpdateVideoRequest,
    VideoDetailResponse,
    VideoIngestResponse,
    VideoItemResponse,
    VideoSegment,
    WechatCandidateItem,
    WechatCandidateListResponse,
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


def _short_video_title(raw_title: str, *, fallback: str) -> str:
    first_line = (raw_title or "").strip().splitlines()[0] if (raw_title or "").strip() else ""
    return first_line[:160].strip() or fallback


def _format_ms_timestamp(ts_ms: int) -> str | None:
    if ts_ms <= 0:
        return None
    try:
        return datetime.fromtimestamp(ts_ms / 1000.0, tz=UTC).isoformat()
    except (OSError, OverflowError, ValueError):
        return None


def _serialize_video_item(
    video: MediaVideo, *, touched_pages: list[str]
) -> VideoItemResponse:
    is_portrait = (
        video.height > video.width if (video.width > 0 and video.height > 0) else False
    )
    return VideoItemResponse(
        id=video.id,
        title=video.title,
        filename=video.filename,
        duration_sec=video.duration_sec,
        width=video.width,
        height=video.height,
        is_portrait=is_portrait,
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
        source_platform=video.source_platform or "upload",
        source_author=video.source_author or "",
        source_url=video.source_url or "",
        local_archive_path=video.local_archive_path,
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


def _to_wechat_candidate_item(
    cand: WechatRawCandidate, *, imported_map: dict[str, str]
) -> WechatCandidateItem:
    fallback = f"视频号_{cand.feed_id[-8:] or cand.external_id[-8:]}"
    imported_id = imported_map.get(cand.external_id)
    return WechatCandidateItem(
        external_id=cand.external_id,
        feed_id=cand.feed_id,
        title=_short_video_title(cand.title, fallback=fallback),
        full_description=cand.title,
        author=cand.author,
        url=cand.url,
        url_token=cand.url_token,
        decode_key=cand.decode_key,
        captured_at=_format_ms_timestamp(cand.captured_at_ms),
        already_imported=imported_id is not None,
        imported_video_id=imported_id,
    )


class VideoService:
    """Domain service owning video records, WeChat/Douyin acquisition, and short-tx ASR pipeline."""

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
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
        source_file = _resolve_safe_media_file(Path(cfg.media_path), rel_file_path)
        archive_path = await asyncio.to_thread(
            archive_original_video_locally,
            source_file=source_file,
            save_dir=cfg.video_save_dir,
            title=final_title,
            platform="upload",
            fallback=video_id,
        )
        video = MediaVideo(
            id=video_id,
            title=final_title,
            filename=orig_name,
            file_path=rel_file_path,
            file_size=file_size,
            status="uploaded",
            tags_json=parse_tags_input(raw_tags),
            source_platform="upload",
            local_archive_path=archive_path,
        )
        async with session_factory() as session:
            await VideoRepository(session).add(video)
            await session.commit()
        return _serialize_video_item(video, touched_pages=[])

    async def list_wechat_candidates(
        self, session_factory: async_sessionmaker[AsyncSession]
    ) -> WechatCandidateListResponse:
        supported = sys.platform == "win32"
        profiles_found, raw_items = (
            await asyncio.to_thread(scan_wechat_candidates) if supported else (False, [])
        )
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
            imported_map = await VideoRepository(session).get_imported_external_map(
                [c.external_id for c in raw_items]
            )
        items = [_to_wechat_candidate_item(c, imported_map=imported_map) for c in raw_items]
        return WechatCandidateListResponse(
            supported=supported,
            profiles_found=profiles_found,
            video_save_dir=cfg.video_save_dir,
            items=items,
        )

    async def prepare_wechat_import(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        payload: ImportWechatVideoRequest,
    ) -> tuple[VideoItemResponse, bool]:
        validate_channels_media_url(
            payload.url, url_token=payload.url_token, decode_key=payload.decode_key
        )
        fallback = f"视频号_{payload.external_id[-8:]}"
        clean_title = _short_video_title(payload.title, fallback=fallback)
        readable_name = build_readable_mp4_name(
            clean_title, author=payload.author, platform="wechat_channels", fallback=fallback
        )
        return await self._get_or_create_downloading_record(
            session_factory,
            external_id=payload.external_id,
            title=clean_title,
            filename=readable_name,
            platform="wechat_channels",
            author=payload.author.strip(),
            source_url=payload.url.strip(),
            notes=payload.title.strip(),
            tags=payload.tags or ["微信视频号"],
        )

    async def prepare_douyin_import(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        payload: ImportDouyinVideoRequest,
    ) -> tuple[VideoItemResponse, bool]:
        url = extract_douyin_share_url(payload.text)
        ext_id = compute_douyin_url_external_id(url)
        clean_title = (payload.title or "").strip() or "正在解析抖音视频..."
        readable_name = build_readable_mp4_name(
            clean_title, platform="douyin", fallback=ext_id[-8:]
        )
        return await self._get_or_create_downloading_record(
            session_factory,
            external_id=ext_id,
            title=clean_title,
            filename=readable_name,
            platform="douyin",
            author="",
            source_url=url,
            notes="",
            tags=payload.tags or ["抖音"],
        )

    async def _reuse_existing_record(
        self, session: AsyncSession, *, existing: MediaVideo, title: str
    ) -> tuple[VideoItemResponse, bool]:
        if existing.status != "failed":
            return _serialize_video_item(existing, touched_pages=[]), False
        existing.status = "downloading"
        existing.error_message = None
        existing.title = title
        await session.commit()
        return _serialize_video_item(existing, touched_pages=[]), True

    async def _get_or_create_downloading_record(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        external_id: str,
        title: str,
        filename: str,
        platform: str,
        author: str,
        source_url: str,
        notes: str,
        tags: list[str],
    ) -> tuple[VideoItemResponse, bool]:
        clean_tags = [t.strip() for t in tags if t.strip()]
        async with session_factory() as session:
            repo = VideoRepository(session)
            existing = await repo.get_by_external_id(external_id)
            if existing is not None:
                return await self._reuse_existing_record(session, existing=existing, title=title)
            vid_id = f"vid_{uuid.uuid4().hex[:12]}"
            video = MediaVideo(
                id=vid_id,
                title=title,
                filename=filename,
                file_path=f"videos/{vid_id}/source.mp4",
                status="downloading",
                tags_json=clean_tags,
                notes=notes,
                source_platform=platform,
                source_author=author,
                source_external_id=external_id,
                source_url=source_url,
            )
            await repo.add(video)
            await session.commit()
            return _serialize_video_item(video, touched_pages=[]), True

    async def run_wechat_import_pipeline(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        payload: ImportWechatVideoRequest,
        vault_lock: asyncio.Lock,
    ) -> None:
        try:
            meta, cfg = await self._load_pipeline_input(session_factory, video_id=video_id)
            if meta is None or cfg is None:
                return
            dest_file = _resolve_safe_media_file(Path(cfg.media_path), meta["file_path"])
            file_size = await asyncio.to_thread(
                download_and_decrypt_channels_video,
                url=payload.url,
                url_token=payload.url_token,
                decode_key=payload.decode_key,
                dest_path=dest_file,
            )
            await self._archive_and_finalize(
                session_factory,
                video_id=video_id,
                dest_file=dest_file,
                save_dir=cfg.video_save_dir,
                file_size=file_size,
                title=meta["title"],
                author=payload.author,
                platform="wechat_channels",
            )
            await self.continue_after_download(
                session_factory,
                video_id=video_id,
                auto_transcribe=payload.auto_transcribe,
                auto_ingest=payload.auto_ingest,
                vault_lock=vault_lock,
            )
        except Exception as exc:
            logger.exception("wechat_import_failed", video_id=video_id)
            await self._mark_pipeline_failed(session_factory, video_id=video_id, error=str(exc))

    async def run_douyin_import_pipeline(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        payload: ImportDouyinVideoRequest,
        vault_lock: asyncio.Lock,
    ) -> None:
        try:
            meta, cfg = await self._load_pipeline_input(session_factory, video_id=video_id)
            if meta is None or cfg is None:
                return
            dest_file = _resolve_safe_media_file(Path(cfg.media_path), meta["file_path"])
            dl = await asyncio.to_thread(
                download_douyin_video, share_text=payload.text, target_file=dest_file
            )
            final_title = (payload.title or "").strip() or _short_video_title(
                dl.title, fallback=f"抖音_{dl.external_id[-8:]}"
            )
            await self._archive_and_finalize(
                session_factory,
                video_id=video_id,
                dest_file=dest_file,
                save_dir=cfg.video_save_dir,
                file_size=dl.file_size,
                title=final_title,
                author=dl.author,
                platform="douyin",
                external_id=dl.external_id,
            )
            await self.continue_after_download(
                session_factory,
                video_id=video_id,
                auto_transcribe=payload.auto_transcribe,
                auto_ingest=payload.auto_ingest,
                vault_lock=vault_lock,
            )
        except Exception as exc:
            logger.exception("douyin_import_failed", video_id=video_id)
            await self._mark_pipeline_failed(session_factory, video_id=video_id, error=str(exc))

    async def _archive_and_finalize(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        dest_file: Path,
        save_dir: str,
        file_size: int,
        title: str,
        author: str,
        platform: str,
        external_id: str | None = None,
    ) -> None:
        archive_path = await asyncio.to_thread(
            archive_original_video_locally,
            source_file=dest_file,
            save_dir=save_dir,
            title=title,
            author=author,
            platform=platform,
            fallback=video_id,
        )
        async with session_factory() as session:
            video = await VideoRepository(session).get(video_id)
            if video is None:
                return
            video.file_size = file_size
            video.local_archive_path = archive_path
            video.status = "uploaded"
            video.error_message = None
            video.title = title
            video.filename = Path(archive_path).name
            video.source_author = author
            if external_id:
                video.source_external_id = external_id
            await session.commit()

    async def probe_uploaded_only(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
    ) -> None:
        try:
            meta, cfg = await self._load_pipeline_input(session_factory, video_id=video_id)
            if meta is None or cfg is None:
                return
            media_root = Path(cfg.media_path).resolve()
            video_file = _resolve_safe_media_file(media_root, meta["file_path"])
            await self._probe_and_thumbnail(
                session_factory,
                video_id=video_id,
                media_root=media_root,
                video_file=video_file,
                next_status="uploaded",
            )
        except Exception as exc:
            logger.warning("video_probe_only_failed", video_id=video_id, error=str(exc))

    async def continue_after_download(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        auto_transcribe: bool,
        auto_ingest: bool,
        vault_lock: asyncio.Lock,
    ) -> None:
        if auto_transcribe:
            await self.process_pipeline(
                session_factory,
                video_id=video_id,
                auto_ingest=auto_ingest,
                vault_lock=vault_lock,
            )
        else:
            await self.probe_uploaded_only(session_factory, video_id=video_id)

    async def count_videos(self, session: AsyncSession) -> int:
        return await VideoRepository(session).count_videos()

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
        if video.status in {"downloading", "transcribing", "ingesting"}:
            raise ConflictError("该视频正在处理中，请等待当前任务完成")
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
        if video.status == "ingesting":
            raise ConflictError("该视频正在沉淀知识中，请等待当前任务完成")
        if video.status in {"downloading", "transcribing"}:
            raise ConflictError("该视频正在处理中，请稍后再试")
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

    async def resolve_download_file(
        self, session: AsyncSession, *, video_id: str
    ) -> tuple[Path, str, str]:
        video = await VideoRepository(session).get_or_raise(video_id)
        cfg = await self._settings.get_runtime_config(session)
        archive = Path(video.local_archive_path) if video.local_archive_path else None
        if archive and await asyncio.to_thread(archive.is_file):
            file_path = archive
        else:
            file_path = _resolve_safe_media_file(Path(cfg.media_path), video.file_path)
        if not await asyncio.to_thread(file_path.is_file):
            raise NotFoundError("原视频文件不存在")
        dl_name = build_readable_mp4_name(
            video.title,
            author=video.source_author,
            platform=video.source_platform,
            fallback=video.id,
            ext=file_path.suffix or ".mp4",
        )
        content_type = mimetypes.guess_type(str(file_path))[0] or "video/mp4"
        return file_path, dl_name, content_type

    async def open_local_folder(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str | None,
    ) -> OpenVideoFolderResponse:
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
            video = (
                await VideoRepository(session).get_or_raise(video_id) if video_id else None
            )
        if video is None:
            opened = await asyncio.to_thread(
                reveal_in_windows_explorer, Path(cfg.video_save_dir), select_file=False
            )
            return OpenVideoFolderResponse(opened_path=opened)
        target = (
            Path(video.local_archive_path)
            if video.local_archive_path
            else _resolve_safe_media_file(Path(cfg.media_path), video.file_path)
        )
        exists = await asyncio.to_thread(target.is_file)
        dest = target if exists else Path(cfg.video_save_dir)
        opened = await asyncio.to_thread(
            reveal_in_windows_explorer, dest, select_file=exists
        )
        return OpenVideoFolderResponse(opened_path=opened)

    async def recover_stranded_videos(self, session: AsyncSession) -> int:
        count = await VideoRepository(session).mark_stranded_videos_failed(
            reason="服务重启导致视频处理中断，请重试或点击重新转写"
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
            meta = {
                "title": video.title,
                "filename": video.filename,
                "file_path": video.file_path,
                "source_platform": video.source_platform or "upload",
                "source_author": video.source_author or "",
            }
            return meta, cfg

    async def _probe_and_thumbnail(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        video_id: str,
        media_root: Path,
        video_file: Path,
        next_status: str = "transcribing",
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
            next_status=next_status,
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
            video_meta=video_meta,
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
        next_status: str = "transcribing",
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
            video.status = next_status
            video.error_message = None
            await session.commit()

    async def _write_transcript_raw(
        self,
        *,
        cfg: RuntimeConfig,
        video_id: str,
        video_meta: dict[str, Any],
        duration: float,
        width: int,
        height: int,
        segments: list[dict[str, Any]],
        full_text: str,
        vault_lock: asyncio.Lock,
    ) -> str:
        content = format_transcript_markdown(
            video_id=video_id,
            title=video_meta["title"],
            filename=video_meta["filename"],
            duration_sec=duration,
            width=width,
            height=height,
            segments=segments,
            full_text=full_text,
            source_platform=video_meta["source_platform"],
            source_author=video_meta["source_author"],
        )
        vault = VaultManager(cfg.vault_path)
        async with vault_lock:
            await vault.ensure_initialized_async()
            _, raw_path = await asyncio.to_thread(
                save_raw_document,
                vault,
                title=video_meta["title"],
                content=content,
                source_type="video",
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
