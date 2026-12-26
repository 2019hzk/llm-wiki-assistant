from pydantic import BaseModel, Field


class VideoSegment(BaseModel):
    start: float
    end: float
    text: str


class VideoItemResponse(BaseModel):
    id: str
    title: str
    filename: str
    duration_sec: float
    width: int
    height: int
    is_portrait: bool
    file_size: int
    status: str
    has_thumb: bool
    tags: list[str] = Field(default_factory=list)
    notes: str = ""
    raw_path: str | None = None
    ingest_job_id: str | None = None
    touched_pages: list[str] = Field(default_factory=list)
    error_message: str | None = None
    transcript_preview: str = ""
    created_at: str | None = None


class VideoDetailResponse(VideoItemResponse):
    transcript_text: str = ""
    segments: list[VideoSegment] = Field(default_factory=list)


class UpdateVideoRequest(BaseModel):
    title: str | None = None
    tags: list[str] | None = None
    notes: str | None = None


class DeleteVideoResponse(BaseModel):
    status: str
    id: str


class VideoIngestResponse(BaseModel):
    job_id: str
    video_id: str
    status: str
