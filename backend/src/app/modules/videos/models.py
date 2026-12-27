from typing import Any

from sqlalchemy import BigInteger, Float, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin


class MediaVideo(TimestampMixin, Base):
    __tablename__ = "media_videos"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(512), nullable=False)
    filename: Mapped[str] = mapped_column(String(512), nullable=False)
    file_path: Mapped[str] = mapped_column(String(512), nullable=False)
    thumb_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    duration_sec: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    width: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    height: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    file_size: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="uploaded", index=True)
    transcript_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    segments_json: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB, nullable=True)
    tags_json: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    raw_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    ingest_job_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_platform: Mapped[str] = mapped_column(
        String(32), nullable=False, default="upload", server_default="upload", index=True
    )
    source_author: Mapped[str] = mapped_column(
        String(256), nullable=False, default="", server_default=""
    )
    source_external_id: Mapped[str | None] = mapped_column(
        String(128), nullable=True, index=True
    )
    source_url: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    local_archive_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
