from app.agents.shared.llm_client import LLMClient, ModelTier
from app.agents.workflows.lint.prompts import LINT_AI_PROMPT
from app.agents.workflows.lint.schemas import LintAiResult
from app.modules.lint.schemas import LintAiFinding
from app.modules.settings.schemas import RuntimeConfig


class LintWorkflow:
    """Single-step Pydantic-validated semantic health check workflow."""

    def __init__(self, *, llm_client: LLMClient | None = None) -> None:
        self._llm = llm_client or LLMClient()

    async def analyze_pages(
        self,
        *,
        cfg: RuntimeConfig,
        pages: list[dict[str, str]],
    ) -> tuple[list[LintAiFinding], str | None]:
        if len(pages) < 2:
            return [], "当前 Wiki 页面少于 2 篇，暂无需进行跨页语义冲突巡检。"
        if not cfg.llm_api_key:
            return [], "未配置 LLM API Key，本次仅执行结构化规则巡检。"
        digest = [
            f"- [{p['path']}] {p['title']} | 摘要: {p['summary']} | 片段: {p['body'][:240]}"
            for p in pages[:40]
        ]
        try:
            result, _ = await self._llm.generate_structured(
                cfg,
                tier=ModelTier.DEEP_PLANNER,
                messages=[
                    {"role": "system", "content": LINT_AI_PROMPT},
                    {"role": "user", "content": "\n".join(digest)},
                ],
                response_schema=LintAiResult,
                temperature=0.2,
            )
            return result.ai_findings, None
        except Exception as exc:
            return [], f"AI 语义巡检调用失败（结构巡检已完成）: {exc}"
