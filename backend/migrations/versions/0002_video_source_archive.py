"""add video source metadata and local archive path

Revision ID: 0002_video_source_archive
Revises: 0001_baseline_schema
Create Date: 2026-12-27 09:30:00
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "0002_video_source_archive"
down_revision: str | Sequence[str] | None = "0001_baseline_schema"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        sa.text(
            "ALTER TABLE media_videos "
            "ADD COLUMN IF NOT EXISTS source_platform VARCHAR(32) NOT NULL DEFAULT 'upload', "
            "ADD COLUMN IF NOT EXISTS source_author VARCHAR(256) NOT NULL DEFAULT '', "
            "ADD COLUMN IF NOT EXISTS source_external_id VARCHAR(128), "
            "ADD COLUMN IF NOT EXISTS source_url TEXT NOT NULL DEFAULT '', "
            "ADD COLUMN IF NOT EXISTS local_archive_path VARCHAR(512)"
        )
    )
    op.execute(
        sa.text(
            "CREATE INDEX IF NOT EXISTS ix_media_videos_source_platform "
            "ON media_videos (source_platform)"
        )
    )
    op.execute(
        sa.text(
            "CREATE INDEX IF NOT EXISTS ix_media_videos_source_external_id "
            "ON media_videos (source_external_id)"
        )
    )


def downgrade() -> None:
    op.execute(sa.text("DROP INDEX IF EXISTS ix_media_videos_source_external_id"))
    op.execute(sa.text("DROP INDEX IF EXISTS ix_media_videos_source_platform"))
    op.execute(
        sa.text(
            "ALTER TABLE media_videos "
            "DROP COLUMN IF EXISTS local_archive_path, "
            "DROP COLUMN IF EXISTS source_url, "
            "DROP COLUMN IF EXISTS source_external_id, "
            "DROP COLUMN IF EXISTS source_author, "
            "DROP COLUMN IF EXISTS source_platform"
        )
    )
