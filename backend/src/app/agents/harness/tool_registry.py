from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

import openai
from pydantic import BaseModel, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agents.harness.context import truncate_tool_output
from app.core.exceptions import DomainError
from app.modules.settings.schemas import RuntimeConfig


@dataclass(slots=True)
class ToolContext:
    """Runtime execution context injected by Python dispatcher, hidden from LLM schemas."""

    session_factory: async_sessionmaker[AsyncSession]
    cfg: RuntimeConfig
    collected_citations: dict[str, dict[str, str]] = field(default_factory=dict)

    def record_citation(self, *, path: str, title: str, category: str, summary: str) -> None:
        self.collected_citations[path] = {
            "path": path,
            "title": title,
            "category": category,
            "summary": summary,
        }


ToolHandler = Callable[[Any, ToolContext], Awaitable[str]]


@dataclass(slots=True, frozen=True)
class RegisteredTool:
    name: str
    description: str
    args_model: type[BaseModel]
    handler: ToolHandler


class ToolRegistry:
    """Pydantic-backed tool registry with ValidationError & DomainError self-healing."""

    def __init__(self, tools: list[RegisteredTool]) -> None:
        self._tools: dict[str, RegisteredTool] = {tool.name: tool for tool in tools}

    def openai_tool_schemas(self) -> list[dict[str, Any]]:
        schemas: list[dict[str, Any]] = []
        for spec in self._tools.values():
            schemas.append(
                openai.pydantic_function_tool(
                    spec.args_model,
                    name=spec.name,
                    description=spec.description,
                )  # type: ignore[arg-type]
            )
        return schemas

    async def execute_call(
        self,
        *,
        call_id: str,
        func_name: str,
        raw_args_json: str,
        ctx: ToolContext,
        max_output_chars: int = 6000,
    ) -> dict[str, str]:
        spec = self._tools.get(func_name)
        if spec is None:
            content = f"[TOOL_REJECTED:UNKNOWN_TOOL] 未授权或不存在的工具: {func_name}"
            return {"role": "tool", "tool_call_id": call_id, "content": content}

        try:
            args_payload = raw_args_json.strip() or "{}"
            parsed_args = spec.args_model.model_validate_json(args_payload)
            result = await spec.handler(parsed_args, ctx)
            content = truncate_tool_output(str(result), max_chars=max_output_chars)
        except ValidationError as exc:
            errors = exc.errors(include_url=False)
            content = f"[TOOL_INVALID_ARGS] 参数校验失败，请修正后重试: {errors}"
        except DomainError as exc:
            content = f"[TOOL_REJECTED:{exc.error_code}] {exc.message}"
        return {"role": "tool", "tool_call_id": call_id, "content": content}
