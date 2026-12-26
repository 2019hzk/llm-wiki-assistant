from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any
from uuid import UUID

import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agents.harness.events import AgentStreamEvent
from app.agents.harness.runner import AgentRunOutcome, DisconnectCheck, NativeAgentRunner
from app.agents.harness.tool_registry import ToolContext
from app.agents.shared.llm_client import LLMClient, ModelTier
from app.agents.tools.wiki_tools import build_wiki_read_registry
from app.agents.workflows.ask.prompts import ASK_AGENT_SYSTEM_PROMPT
from app.core.exceptions import DomainError
from app.modules.settings.schemas import RuntimeConfig

logger = structlog.get_logger(__name__)
CompletionHook = Callable[[AgentRunOutcome], Awaitable[None]]


class AskWorkflow:
    """Wiki Q&A research agent powered by NativeAgentRunner and read-only tools."""

    def __init__(
        self,
        *,
        llm_client: LLMClient | None = None,
        max_steps: int = 6,
    ) -> None:
        self._llm = llm_client or LLMClient()
        self._runner = NativeAgentRunner(
            llm_client=self._llm,
            registry=build_wiki_read_registry(),
            max_steps=max_steps,
        )

    async def stream_ask(
        self,
        *,
        session_factory: async_sessionmaker[AsyncSession],
        cfg: RuntimeConfig,
        question: str,
        history_turns: list[dict[str, str]],
        conversation_id: UUID | None = None,
        is_disconnected: DisconnectCheck | None = None,
        on_finish: CompletionHook | None = None,
    ) -> AsyncIterator[AgentStreamEvent]:
        ctx = ToolContext(session_factory=session_factory, cfg=cfg)
        outcome = AgentRunOutcome()
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": ASK_AGENT_SYSTEM_PROMPT},
            *history_turns,
            {"role": "user", "content": question},
        ]
        try:
            async for event in self._runner.stream_events(
                messages=messages,
                ctx=ctx,
                tier=ModelTier.TOOL_WORKER,
                is_disconnected=is_disconnected,
                outcome=outcome,
            ):
                yield event
        except DomainError as exc:
            outcome.status = "failed"
            logger.warning("ask_stream_domain_error", code=exc.error_code, message=exc.message)
            yield AgentStreamEvent(
                type="run.error", data={"code": exc.error_code, "message": exc.message}
            )
            return
        except Exception as exc:
            outcome.status = "failed"
            logger.exception("ask_stream_failed")
            yield AgentStreamEvent(
                type="run.error",
                data={"code": "ASK_STREAM_ERROR", "message": f"问答流式生成失败: {exc}"},
            )
            return

        if on_finish is not None:
            await on_finish(outcome)

        if outcome.status == "cancelled":
            logger.info("ask_stream_cancelled", conversation_id=str(conversation_id or ""))
            return

        yield AgentStreamEvent(
            type="run.done",
            data={
                "answer": outcome.answer,
                "citations": outcome.citations,
                "token_usage": outcome.token_usage.to_dict(),
                "conversation_id": str(conversation_id) if conversation_id else None,
            },
        )

    async def run_ask(
        self,
        *,
        session_factory: async_sessionmaker[AsyncSession],
        cfg: RuntimeConfig,
        question: str,
        history_turns: list[dict[str, str]],
        conversation_id: UUID | None = None,
        on_finish: CompletionHook | None = None,
    ) -> AgentRunOutcome:
        ctx = ToolContext(session_factory=session_factory, cfg=cfg)
        outcome = AgentRunOutcome()
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": ASK_AGENT_SYSTEM_PROMPT},
            *history_turns,
            {"role": "user", "content": question},
        ]
        async for _ in self._runner.stream_events(
            messages=messages,
            ctx=ctx,
            tier=ModelTier.TOOL_WORKER,
            outcome=outcome,
        ):
            pass
        if on_finish is not None:
            await on_finish(outcome)
        return outcome
