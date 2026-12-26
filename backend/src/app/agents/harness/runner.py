import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

import structlog

from app.agents.harness.context import trim_messages_atomically
from app.agents.harness.events import AgentStreamEvent
from app.agents.harness.tool_registry import ToolContext, ToolRegistry
from app.agents.shared.llm_client import LLMClient, ModelTier, TokenUsageSummary

logger = structlog.get_logger(__name__)
DisconnectCheck = Callable[[], Awaitable[bool]]


@dataclass(slots=True)
class ToolCallBuffer:
    call_id: str = ""
    name: str = ""
    arguments: str = ""


@dataclass(slots=True)
class AgentRunOutcome:
    answer: str = ""
    status: str = "completed"
    citations: list[dict[str, str]] = field(default_factory=list)
    token_usage: TokenUsageSummary = field(default_factory=TokenUsageSummary)


def _accumulate_tool_delta(buffers: dict[int, ToolCallBuffer], tc_delta: Any) -> None:
    idx = int(getattr(tc_delta, "index", 0) or 0)
    buf = buffers.setdefault(idx, ToolCallBuffer())
    if getattr(tc_delta, "id", None):
        buf.call_id = str(tc_delta.id)
    fn = getattr(tc_delta, "function", None)
    if fn is None:
        return
    if getattr(fn, "name", None):
        buf.name += str(fn.name)
    if getattr(fn, "arguments", None):
        buf.arguments += str(fn.arguments)


def _build_assistant_tool_message(
    text: str, buffers: dict[int, ToolCallBuffer]
) -> tuple[dict[str, Any], list[ToolCallBuffer]]:
    ordered = [buffers[idx] for idx in sorted(buffers)]
    tool_calls_payload: list[dict[str, Any]] = []
    for idx, buf in enumerate(ordered):
        if not buf.call_id:
            buf.call_id = f"call_{idx}"
        tool_calls_payload.append(
            {
                "id": buf.call_id,
                "type": "function",
                "function": {"name": buf.name, "arguments": buf.arguments or "{}"},
            }
        )
    return (
        {"role": "assistant", "content": text or "", "tool_calls": tool_calls_payload},
        ordered,
    )


class NativeAgentRunner:
    """Real-time streaming tool loop with max_steps breaker and disconnect cancellation."""

    def __init__(
        self,
        *,
        llm_client: LLMClient,
        registry: ToolRegistry,
        max_steps: int = 6,
    ) -> None:
        self._llm = llm_client
        self._registry = registry
        self._max_steps = max_steps

    async def stream_events(
        self,
        *,
        messages: list[dict[str, Any]],
        ctx: ToolContext,
        tier: ModelTier = ModelTier.TOOL_WORKER,
        is_disconnected: DisconnectCheck | None = None,
        outcome: AgentRunOutcome | None = None,
    ) -> AsyncIterator[AgentStreamEvent]:
        run_state = outcome if outcome is not None else AgentRunOutcome()
        working = list(messages)
        tool_schemas = self._registry.openai_tool_schemas()

        for step in range(1, self._max_steps + 1):
            if await _check_disconnected(is_disconnected):
                run_state.status = "cancelled"
                yield AgentStreamEvent(type="run.cancelled", data={"step": step})
                return

            yield AgentStreamEvent(
                type="agent.step", data={"step": step, "message": _step_label(step)}
            )
            text_parts: list[str] = []
            buffers: dict[int, ToolCallBuffer] = {}
            cancelled = False

            async for ev in self._stream_model_turn(
                trimmed=trim_messages_atomically(working),
                ctx=ctx,
                tier=tier,
                tool_schemas=tool_schemas,
                is_disconnected=is_disconnected,
                usage=run_state.token_usage,
                text_parts=text_parts,
                buffers=buffers,
            ):
                if ev.type == "run.cancelled":
                    cancelled = True
                yield ev
            if cancelled:
                run_state.status = "cancelled"
                return

            step_text = "".join(text_parts)
            if not buffers:
                run_state.answer = step_text.strip()
                run_state.citations = list(ctx.collected_citations.values())
                return

            assistant_msg, ordered_calls = _build_assistant_tool_message(step_text, buffers)
            working.append(assistant_msg)
            async for tool_event, tool_msg in self._run_tool_batch(
                ordered_calls, ctx=ctx, is_disconnected=is_disconnected
            ):
                if tool_event is not None:
                    yield tool_event
                if tool_msg is not None:
                    working.append(tool_msg)

        async for final_ev in self._stream_forced_final(
            working=working,
            ctx=ctx,
            tier=tier,
            run_state=run_state,
            is_disconnected=is_disconnected,
        ):
            yield final_ev

    async def _stream_model_turn(
        self,
        *,
        trimmed: list[dict[str, Any]],
        ctx: ToolContext,
        tier: ModelTier,
        tool_schemas: list[dict[str, Any]],
        is_disconnected: DisconnectCheck | None,
        usage: TokenUsageSummary,
        text_parts: list[str],
        buffers: dict[int, ToolCallBuffer],
    ) -> AsyncIterator[AgentStreamEvent]:
        stream = self._llm.stream_chat_completion(
            ctx.cfg, tier=tier, messages=trimmed, tools=tool_schemas or None, temperature=0.3
        )
        async for chunk in stream:
            if await _check_disconnected(is_disconnected):
                yield AgentStreamEvent(type="run.cancelled", data={"reason": "client_disconnected"})
                return
            usage.add_usage(getattr(chunk, "usage", None))
            choices = getattr(chunk, "choices", None) or []
            delta = getattr(choices[0], "delta", None) if choices else None
            if delta is None:
                continue
            piece = getattr(delta, "content", None)
            if piece:
                text_parts.append(str(piece))
                yield AgentStreamEvent(type="text.delta", data={"delta": str(piece)})
            for tc_delta in getattr(delta, "tool_calls", None) or []:
                _accumulate_tool_delta(buffers, tc_delta)

    async def _run_tool_batch(
        self,
        calls: list[ToolCallBuffer],
        *,
        ctx: ToolContext,
        is_disconnected: DisconnectCheck | None,
    ) -> AsyncIterator[tuple[AgentStreamEvent | None, dict[str, str] | None]]:
        for call in calls:
            yield (
                AgentStreamEvent(
                    type="tool.start", data={"tool": call.name, "call_id": call.call_id}
                ),
                None,
            )
        if await _check_disconnected(is_disconnected):
            return

        results: dict[str, dict[str, str]] = {}

        async def _invoke(call: ToolCallBuffer) -> None:
            results[call.call_id] = await self._registry.execute_call(
                call_id=call.call_id,
                func_name=call.name,
                raw_args_json=call.arguments,
                ctx=ctx,
            )

        async with asyncio.TaskGroup() as group:
            for call in calls:
                group.create_task(_invoke(call))

        for call in calls:
            tool_msg = results[call.call_id]
            yield (
                AgentStreamEvent(
                    type="tool.end",
                    data={
                        "tool": call.name,
                        "call_id": call.call_id,
                        "ok": not tool_msg["content"].startswith("[TOOL_"),
                    },
                ),
                tool_msg,
            )

    async def _stream_forced_final(
        self,
        *,
        working: list[dict[str, Any]],
        ctx: ToolContext,
        tier: ModelTier,
        run_state: AgentRunOutcome,
        is_disconnected: DisconnectCheck | None,
    ) -> AsyncIterator[AgentStreamEvent]:
        final_messages = [
            *trim_messages_atomically(working),
            {
                "role": "user",
                "content": (
                    "已达到最大检索步数，请立即基于目前掌握的知识库证据给出完整回答并附带双链引用。"
                ),
            },
        ]
        parts: list[str] = []
        stream = self._llm.stream_chat_completion(
            ctx.cfg, tier=tier, messages=final_messages, tools=None, temperature=0.3
        )
        async for chunk in stream:
            if await _check_disconnected(is_disconnected):
                run_state.status = "cancelled"
                yield AgentStreamEvent(type="run.cancelled", data={"reason": "client_disconnected"})
                return
            run_state.token_usage.add_usage(getattr(chunk, "usage", None))
            choices = getattr(chunk, "choices", None) or []
            delta = getattr(choices[0], "delta", None) if choices else None
            piece = getattr(delta, "content", None) if delta else None
            if piece:
                parts.append(str(piece))
                yield AgentStreamEvent(type="text.delta", data={"delta": str(piece)})
        run_state.answer = "".join(parts).strip()
        run_state.citations = list(ctx.collected_citations.values())


async def _check_disconnected(fn: DisconnectCheck | None) -> bool:
    return False if fn is None else await fn()


def _step_label(step: int) -> str:
    if step == 1:
        return "正在检索知识库目录与相关页面..."
    return f"正在执行第 {step} 轮推理与证据核验..."
