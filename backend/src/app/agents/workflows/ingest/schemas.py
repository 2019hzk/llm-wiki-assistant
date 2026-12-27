from typing import Literal

from pydantic import BaseModel, Field

IngestActionOp = Literal["create", "update"]
WikiCategory = Literal["concepts", "topics", "entities"]


class IngestPlanAction(BaseModel):
    op: IngestActionOp = Field(description="操作类型：create 或 update")
    path: str = Field(min_length=1, description="目标页面路径，如 concepts/llm-wiki.md")
    title: str = Field(min_length=1, description="页面中文或中英标题")
    category: WikiCategory = Field(description="分类目录：concepts / topics / entities")
    reason: str = Field(default="", description="创建或更新该页面的原因")
    key_points: list[str] = Field(default_factory=list, description="需要沉淀的核心要点")
    related_links: list[str] = Field(default_factory=list, description="建议建立双链的相关页面")


class IngestPlan(BaseModel):
    summary: str = Field(min_length=1, description="一句话总结本次入库的核心收获（不超过40字）")
    content_summary: str = Field(default="", description="面向读者的原始资料中文内容摘要")
    actions: list[IngestPlanAction] = Field(
        min_length=1,
        max_length=6,
        description="本次需要创建或增量更新的 1~5 个最相关页面操作",
    )


class CompiledWikiPage(BaseModel):
    title: str = Field(min_length=1, description="页面标题")
    summary: str = Field(default="", description="一句话摘要（不超过35字，用于 index.md）")
    aliases: list[str] = Field(default_factory=list, description="页面别名列表")
    body: str = Field(min_length=1, description="完整 Markdown 正文（不含 frontmatter）")
