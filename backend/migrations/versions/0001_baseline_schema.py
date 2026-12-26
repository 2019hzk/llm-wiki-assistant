"""baseline async schema with pgvector, lint reports, and conversation memory

Revision ID: 0001_baseline_schema
Revises:
Create Date: 2026-12-26 10:55:00
"""

from collections.abc import Sequence

from alembic import op
from pgvector.sqlalchemy import Vector
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0001_baseline_schema"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names(schema="public"))

    op.execute(sa.text("CREATE EXTENSION IF NOT EXISTS vector"))

    if "ingest_jobs" not in existing_tables:
        op.create_table(
            "ingest_jobs",
            sa.Column("id", sa.String(length=64), nullable=False),
            sa.Column("raw_path", sa.String(length=512), nullable=False),
            sa.Column("title", sa.String(length=512), nullable=False, server_default=""),
            sa.Column("source_type", sa.String(length=32), nullable=False, server_default="note"),
            sa.Column("status", sa.String(length=32), nullable=False, server_default="pending"),
            sa.Column("stage_detail", sa.String(length=256), nullable=True),
            sa.Column("plan_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
            sa.Column("touched_pages", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
            sa.Column("commit_hash", sa.String(length=64), nullable=True),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column("token_usage_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
            sa.PrimaryKeyConstraint("id", name="pk_ingest_jobs"),
        )
    else:
        op.execute(
            sa.text(
                "ALTER TABLE ingest_jobs "
                "ADD COLUMN IF NOT EXISTS stage_detail VARCHAR(256), "
                "ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"
            )
        )
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_ingest_jobs_status ON ingest_jobs (status)"))

    if "pages" not in existing_tables:
        op.create_table(
            "pages",
            sa.Column("path", sa.String(length=512), nullable=False),
            sa.Column("title", sa.String(length=512), nullable=False),
            sa.Column("category", sa.String(length=64), nullable=False),
            sa.Column("summary", sa.Text(), nullable=False, server_default=""),
            sa.Column("body", sa.Text(), nullable=False, server_default=""),
            sa.Column("updated_at", sa.String(length=64), nullable=False, server_default=""),
            sa.Column("updated_at_ts", sa.DateTime(timezone=True), nullable=True),
            sa.Column("content_hash", sa.String(length=64), nullable=False),
            sa.Column("embedding", Vector(1536), nullable=True),
            sa.PrimaryKeyConstraint("path", name="pk_pages"),
        )
    else:
        op.execute(
            sa.text(
                "ALTER TABLE pages "
                "ADD COLUMN IF NOT EXISTS updated_at_ts TIMESTAMPTZ, "
                "ADD COLUMN IF NOT EXISTS embedding vector(1536)"
            )
        )
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_pages_category ON pages (category)"))

    if "page_links" not in existing_tables:
        op.create_table(
            "page_links",
            sa.Column("source_path", sa.String(length=512), nullable=False),
            sa.Column("target_path", sa.String(length=512), nullable=False),
            sa.PrimaryKeyConstraint("source_path", "target_path", name="pk_page_links"),
        )
    op.execute(
        sa.text("CREATE INDEX IF NOT EXISTS ix_page_links_target_path ON page_links (target_path)")
    )

    if "media_videos" not in existing_tables:
        op.create_table(
            "media_videos",
            sa.Column("id", sa.String(length=64), nullable=False),
            sa.Column("title", sa.String(length=512), nullable=False),
            sa.Column("filename", sa.String(length=512), nullable=False),
            sa.Column("file_path", sa.String(length=512), nullable=False),
            sa.Column("thumb_path", sa.String(length=512), nullable=True),
            sa.Column("duration_sec", sa.Float(), nullable=False, server_default="0"),
            sa.Column("width", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("height", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("file_size", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("status", sa.String(length=32), nullable=False, server_default="uploaded"),
            sa.Column("transcript_text", sa.Text(), nullable=False, server_default=""),
            sa.Column("segments_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
            sa.Column("tags_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
            sa.Column("notes", sa.Text(), nullable=False, server_default=""),
            sa.Column("raw_path", sa.String(length=512), nullable=True),
            sa.Column("ingest_job_id", sa.String(length=64), nullable=True),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.PrimaryKeyConstraint("id", name="pk_media_videos"),
        )
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_media_videos_status ON media_videos (status)"))
    op.execute(
        sa.text(
            "CREATE INDEX IF NOT EXISTS ix_media_videos_ingest_job_id ON media_videos (ingest_job_id)"
        )
    )

    if "runtime_preferences" not in existing_tables:
        op.create_table(
            "runtime_preferences",
            sa.Column("key", sa.String(length=128), nullable=False),
            sa.Column("value_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.PrimaryKeyConstraint("key", name="pk_runtime_preferences"),
        )

    if "app_settings" in existing_tables:
        op.execute(
            sa.text(
                "INSERT INTO runtime_preferences (key, value_json, updated_at) "
                "SELECT key, value_json, updated_at FROM app_settings "
                "WHERE key = 'runtime_config' "
                "ON CONFLICT (key) DO NOTHING"
            )
        )

    if "lint_reports" not in existing_tables:
        op.create_table(
            "lint_reports",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("total_pages", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("total_links", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("health_score", sa.Integer(), nullable=False, server_default="100"),
            sa.Column("used_ai", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("report_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.PrimaryKeyConstraint("id", name="pk_lint_reports"),
        )

    if "conversations" not in existing_tables:
        op.create_table(
            "conversations",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("title", sa.String(length=256), nullable=False, server_default="新对话"),
            sa.Column("status", sa.String(length=32), nullable=False, server_default="active"),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.PrimaryKeyConstraint("id", name="pk_conversations"),
        )

    if "messages" not in existing_tables:
        op.create_table(
            "messages",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("conversation_id", sa.Uuid(), nullable=False),
            sa.Column("role", sa.String(length=32), nullable=False),
            sa.Column("content", sa.Text(), nullable=False, server_default=""),
            sa.Column("status", sa.String(length=32), nullable=False, server_default="completed"),
            sa.Column("citations_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
            sa.Column("token_usage_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.ForeignKeyConstraint(
                ["conversation_id"],
                ["conversations.id"],
                name="fk_messages_conversation_id_conversations",
                ondelete="CASCADE",
            ),
            sa.PrimaryKeyConstraint("id", name="pk_messages"),
        )
    op.execute(
        sa.text("CREATE INDEX IF NOT EXISTS ix_messages_conversation_id ON messages (conversation_id)")
    )


def downgrade() -> None:
    op.drop_table("messages")
    op.drop_table("conversations")
    op.drop_table("lint_reports")
    op.drop_table("runtime_preferences")
    op.execute(
        sa.text(
            "ALTER TABLE pages "
            "DROP COLUMN IF EXISTS embedding, "
            "DROP COLUMN IF EXISTS updated_at_ts"
        )
    )
    op.execute(
        sa.text(
            "ALTER TABLE ingest_jobs "
            "DROP COLUMN IF EXISTS stage_detail, "
            "DROP COLUMN IF EXISTS updated_at"
        )
    )
