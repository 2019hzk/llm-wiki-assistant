from typing import Any

from pydantic import BaseModel, Field, HttpUrl


class CaptureUrlRequest(BaseModel):
    url: HttpUrl
    note: str | None = None


class CaptureNoteRequest(BaseModel):
    title: str
    content: str


class IngestJobResponse(BaseModel):
    id: str
    raw_path: str
    title: str
    source_type: str
    status: str
    stage_detail: str | None = None
    plan_json: dict[str, Any] | None = None
    touched_pages: list[str] = Field(default_factory=list)
    commit_hash: str | None = None
    error_message: str | None = None
    token_usage: dict[str, Any] | None = None
    created_at: str | None = None
    finished_at: str | None = None
