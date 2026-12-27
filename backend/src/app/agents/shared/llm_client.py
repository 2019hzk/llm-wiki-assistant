import asyncio
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass
from enum import StrEnum
from typing import Any, TypeVar

import openai
import structlog
from openai import (
    APIConnectionError,
    APITimeoutError,
    AsyncOpenAI,
    BadRequestError,
    InternalServerError,
    RateLimitError,
    UnprocessableEntityError,
)
from pydantic import BaseModel, ValidationError

from app.core.exceptions import ExternalServiceError, ValidationDomainError
from app.modules.settings.schemas import RuntimeConfig

logger = structlog.get_logger(__name__)
SchemaT = TypeVar("SchemaT", bound=BaseModel)

TRANSIENT_ERRORS = (
    APIConnectionError,
    APITimeoutError,
    RateLimitError,
    InternalServerError,
)
NATIVE_PARSE_FALLBACK_ERRORS = (
    BadRequestError,
    UnprocessableEntityError,
    ValidationError,
    ValueError,
    TypeError,
    AttributeError,
)


class ModelTier(StrEnum):
    FAST_ROUTER = "fast_router"
    DEEP_PLANNER = "deep_planner"
    TOOL_WORKER = "tool_worker"


@dataclass(slots=True)
class TokenUsageSummary:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0

    def add_usage(self, usage: Any) -> None:
        if usage is None:
            return
        self.prompt_tokens += int(getattr(usage, "prompt_tokens", 0) or 0)
        self.completion_tokens += int(getattr(usage, "completion_tokens", 0) or 0)
        self.total_tokens += int(getattr(usage, "total_tokens", 0) or 0)

    def merge(self, other: "TokenUsageSummary") -> None:
        self.prompt_tokens += other.prompt_tokens
        self.completion_tokens += other.completion_tokens
        self.total_tokens += other.total_tokens

    def to_dict(self) -> dict[str, int]:
        return {
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "total_tokens": self.total_tokens,
        }


def resolve_model_for_tier(cfg: RuntimeConfig, tier: ModelTier) -> str:
    if tier == ModelTier.FAST_ROUTER:
        return cfg.llm_router_model or cfg.llm_plan_model
    if tier == ModelTier.DEEP_PLANNER:
        return cfg.llm_plan_model
    return cfg.llm_compile_model or cfg.llm_plan_model


def build_openai_client(cfg: RuntimeConfig, *, timeout: float = 180.0) -> AsyncOpenAI:
    if not cfg.llm_api_key:
        raise ValidationDomainError("尚未配置 LLM API Key，请先在「系统设置」填写模型配置。")
    return AsyncOpenAI(
        api_key=cfg.llm_api_key,
        base_url=cfg.llm_base_url,
        timeout=timeout,
        max_retries=0,
    )


async def _retry_transient(
    coro_factory: Any,
    *,
    max_attempts: int = 3,
    base_delay: float = 0.8,
) -> Any:
    last_exc: Exception | None = None
    for attempt in range(1, max_attempts + 1):
        try:
            return await coro_factory()
        except TRANSIENT_ERRORS as exc:
            last_exc = exc
            if attempt >= max_attempts:
                break
            await asyncio.sleep(base_delay * (2 ** (attempt - 1)))
    raise ExternalServiceError(f"大模型网关请求失败: {last_exc}") from last_exc


class LLMClient:
    """Unified AsyncOpenAI gateway with tier routing, structured self-heal, and tracing."""

    async def check_connection(self, cfg: RuntimeConfig) -> None:
        models = dict.fromkeys(
            resolve_model_for_tier(cfg, tier)
            for tier in (ModelTier.DEEP_PLANNER, ModelTier.TOOL_WORKER)
        )
        async with build_openai_client(cfg, timeout=12.0) as client:
            for model in models:
                response = await client.chat.completions.create(
                    model=model,
                    messages=[{"role": "user", "content": "Reply OK."}],
                    max_tokens=16,
                )
                if not response.choices:
                    raise ExternalServiceError("模型没有返回有效响应")

    async def generate_structured(
        self,
        cfg: RuntimeConfig,
        *,
        tier: ModelTier,
        messages: list[dict[str, Any]],
        response_schema: type[SchemaT],
        temperature: float = 0.2,
        max_retries: int = 2,
    ) -> tuple[SchemaT, TokenUsageSummary]:
        client = build_openai_client(cfg)
        model = resolve_model_for_tier(cfg, tier)
        usage = TokenUsageSummary()
        started = time.perf_counter()

        parsed = await self._try_native_parse(
            client,
            model=model,
            messages=messages,
            response_schema=response_schema,
            temperature=temperature,
            usage=usage,
        )
        if parsed is None:
            parsed = await self._extract_via_forced_tool(
                client,
                model=model,
                messages=messages,
                response_schema=response_schema,
                temperature=temperature,
                max_retries=max_retries,
                usage=usage,
            )

        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        logger.info(
            "llm_structured_done",
            tier=tier.value,
            model=model,
            schema=response_schema.__name__,
            elapsed_ms=elapsed_ms,
            tokens=usage.total_tokens,
        )
        return parsed, usage

    async def _try_native_parse(
        self,
        client: AsyncOpenAI,
        *,
        model: str,
        messages: list[dict[str, Any]],
        response_schema: type[SchemaT],
        temperature: float,
        usage: TokenUsageSummary,
    ) -> SchemaT | None:
        try:
            resp: Any = await _retry_transient(
                lambda: client.chat.completions.parse(
                    model=model,
                    temperature=temperature,
                    messages=messages,  # type: ignore[arg-type]
                    response_format=response_schema,
                )
            )
            usage.add_usage(getattr(resp, "usage", None))
            choice = resp.choices[0] if getattr(resp, "choices", None) else None
            parsed = getattr(getattr(choice, "message", None), "parsed", None)
            if isinstance(parsed, response_schema):
                return parsed
            return None
        except NATIVE_PARSE_FALLBACK_ERRORS as exc:
            logger.info(
                "llm_native_parse_fallback",
                model=model,
                schema=response_schema.__name__,
                reason=str(exc)[:200],
            )
            return None

    async def _extract_via_forced_tool(
        self,
        client: AsyncOpenAI,
        *,
        model: str,
        messages: list[dict[str, Any]],
        response_schema: type[SchemaT],
        temperature: float,
        max_retries: int,
        usage: TokenUsageSummary,
    ) -> SchemaT:
        tool_def = openai.pydantic_function_tool(response_schema)
        tool_name = response_schema.__name__
        working: list[dict[str, Any]] = list(messages)
        last_error = "模型未返回符合结构要求的输出"

        for _ in range(max_retries + 1):
            resp: Any = await _retry_transient(
                lambda msgs=working: client.chat.completions.create(
                    model=model,
                    temperature=temperature,
                    messages=msgs,  # type: ignore[arg-type]
                    tools=[tool_def],
                    tool_choice={"type": "function", "function": {"name": tool_name}},
                )
            )
            usage.add_usage(getattr(resp, "usage", None))
            parsed, err = _parse_forced_tool_response(resp, response_schema)
            if parsed is not None:
                return parsed
            last_error = err
            working.append(
                {
                    "role": "user",
                    "content": (
                        f"上一次结构化输出校验失败：{err}。"
                        f"请严格按 {tool_name} 的字段规范重新调用工具输出合法 JSON。"
                    ),
                }
            )
        raise ExternalServiceError(f"结构化输出重试耗尽（{tool_name}）: {last_error}")

    async def stream_chat_completion(
        self,
        cfg: RuntimeConfig,
        *,
        tier: ModelTier,
        messages: list[dict[str, Any]],
        tools: list[Any] | None = None,
        temperature: float = 0.3,
    ) -> AsyncIterator[Any]:
        client = build_openai_client(cfg)
        model = resolve_model_for_tier(cfg, tier)
        kwargs: dict[str, Any] = {
            "model": model,
            "temperature": temperature,
            "messages": messages,
            "stream": True,
            "stream_options": {"include_usage": True},
        }
        if tools:
            kwargs["tools"] = tools

        stream = await self._open_stream_with_fallback(client, kwargs)
        async for chunk in stream:
            yield chunk

    async def _open_stream_with_fallback(
        self, client: AsyncOpenAI, kwargs: dict[str, Any]
    ) -> Any:
        try:
            return await _retry_transient(lambda: client.chat.completions.create(**kwargs))
        except BadRequestError:
            fallback_kwargs = {k: v for k, v in kwargs.items() if k != "stream_options"}
            return await _retry_transient(
                lambda: client.chat.completions.create(**fallback_kwargs)
            )

    async def create_embeddings(
        self,
        cfg: RuntimeConfig,
        *,
        texts: list[str],
    ) -> list[list[float]] | None:
        if not cfg.embedding_model or not texts:
            return None
        api_key = cfg.embedding_api_key or cfg.llm_api_key
        base_url = cfg.embedding_base_url or cfg.llm_base_url
        if not api_key:
            return None
        client = AsyncOpenAI(api_key=api_key, base_url=base_url, timeout=30.0, max_retries=0)
        try:
            resp = await client.embeddings.create(model=cfg.embedding_model, input=texts)
            return [list(item.embedding) for item in resp.data]
        except Exception as exc:
            logger.warning("embedding_generation_failed", model=cfg.embedding_model, error=str(exc))
            return None


def _parse_forced_tool_response[ModelT: BaseModel](
    resp: Any, response_schema: type[ModelT]
) -> tuple[ModelT | None, str]:
    choice = resp.choices[0] if getattr(resp, "choices", None) else None
    message = getattr(choice, "message", None)
    tool_calls = getattr(message, "tool_calls", None) or []
    raw_json = (
        getattr(tool_calls[0].function, "arguments", "")
        if tool_calls
        else (getattr(message, "content", None) or "")
    )
    if not raw_json.strip():
        return None, "模型返回空内容，未调用目标结构化工具"
    try:
        return response_schema.model_validate_json(raw_json), ""
    except ValidationError as exc:
        return None, str(exc.errors(include_url=False))[:500]
