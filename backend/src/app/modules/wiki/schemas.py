from typing import Any

from pydantic import BaseModel, Field


class WikiPageSummary(BaseModel):
    path: str
    title: str
    category: str
    summary: str
    updated_at: str


class RawFileSummary(BaseModel):
    path: str
    title: str
    source_type: str
    source_url: str | None = None
    captured_at: str
    status: str


class WikiTreeResponse(BaseModel):
    categories: dict[str, list[WikiPageSummary]]
    total_pages: int
    raw_files: list[RawFileSummary]


class BacklinkItem(BaseModel):
    path: str
    title: str
    category: str
    summary: str


class WikiPageDetailResponse(BaseModel):
    path: str
    is_raw: bool
    is_special: bool
    meta: dict[str, Any] = Field(default_factory=dict)
    body: str
    raw_markdown: str
    backlinks: list[BacklinkItem] = Field(default_factory=list)


class UpdateWikiPageRequest(BaseModel):
    path: str
    content: str
    commit_message: str | None = None


class UpdateWikiPageResponse(BaseModel):
    path: str
    commit_hash: str | None = None


class WikiSearchHit(BaseModel):
    path: str
    title: str
    category: str
    summary: str
    snippet: str
    updated_at: str


class WikiSearchResponse(BaseModel):
    query: str
    results: list[WikiSearchHit]


class ReindexResponse(BaseModel):
    status: str
    pages: int
    links: int


class GraphNode(BaseModel):
    id: str
    path: str
    title: str
    category: str
    summary: str
    degree: int


class GraphLink(BaseModel):
    source: str
    target: str


class WikiGraphResponse(BaseModel):
    nodes: list[GraphNode]
    links: list[GraphLink]


class WikiOverviewResponse(BaseModel):
    pages: int
    links: int
    videos: int
    ingested_today: int
