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
    source_platform: str = "upload"
    source_author: str = ""
    source_url: str = ""
    local_archive_path: str | None = None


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


class WechatCandidateItem(BaseModel):
    external_id: str
    feed_id: str
    title: str
    full_description: str = ""
    author: str = ""
    url: str
    url_token: str = ""
    decode_key: str = ""
    captured_at: str | None = None
    already_imported: bool = False
    imported_video_id: str | None = None


class WechatCandidateListResponse(BaseModel):
    supported: bool
    profiles_found: bool
    video_save_dir: str
    items: list[WechatCandidateItem] = Field(default_factory=list)


class ImportWechatVideoRequest(BaseModel):
    external_id: str = Field(min_length=3, max_length=128)
    url: str = Field(min_length=8, max_length=4096)
    url_token: str = Field(default="", max_length=4096)
    decode_key: str = Field(default="", max_length=64)
    title: str = Field(default="", max_length=512)
    author: str = Field(default="", max_length=256)
    tags: list[str] = Field(default_factory=list)
    auto_transcribe: bool = True
    auto_ingest: bool = True


class ImportDouyinVideoRequest(BaseModel):
    text: str = Field(min_length=4, max_length=16384)
    title: str | None = Field(default=None, max_length=512)
    tags: list[str] = Field(default_factory=list)
    auto_transcribe: bool = True
    auto_ingest: bool = True


class OpenVideoFolderRequest(BaseModel):
    video_id: str | None = None


class OpenVideoFolderResponse(BaseModel):
    opened_path: str
