from uuid import UUID

from pydantic import BaseModel, Field


class LintRunRequest(BaseModel):
    use_ai: bool = True


class LintPageIssue(BaseModel):
    path: str
    title: str
    category: str


class BrokenLinkIssue(BaseModel):
    source: str
    missing_target: str


class LintAiFinding(BaseModel):
    type: str
    severity: str
    title: str
    detail: str
    pages: list[str] = Field(default_factory=list)


class LintReportResponse(BaseModel):
    checked_at: str
    total_pages: int
    total_links: int
    health_score: int
    orphan_pages: list[LintPageIssue] = Field(default_factory=list)
    broken_links: list[BrokenLinkIssue] = Field(default_factory=list)
    ungrounded_pages: list[LintPageIssue] = Field(default_factory=list)
    ai_findings: list[LintAiFinding] = Field(default_factory=list)
    ai_note: str | None = None


class LintReportHistoryItem(BaseModel):
    id: UUID
    checked_at: str
    total_pages: int
    total_links: int
    health_score: int
    used_ai: bool
