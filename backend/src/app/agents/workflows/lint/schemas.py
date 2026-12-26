from pydantic import BaseModel, Field

from app.modules.lint.schemas import LintAiFinding


class LintAiResult(BaseModel):
    ai_findings: list[LintAiFinding] = Field(
        default_factory=list,
        description="发现的跨页观点冲突、主题重复或体系缺口问题列表",
    )
