from typing import Any, Literal

from pydantic import BaseModel, Field

StreamEventType = Literal[
    "text.delta",
    "agent.step",
    "tool.start",
    "tool.end",
    "run.done",
    "run.cancelled",
    "run.error",
]


class AgentStreamEvent(BaseModel):
    """Unified POST SSE event envelope aligned with frontend stream consumer."""

    type: StreamEventType
    data: dict[str, Any] = Field(default_factory=dict)

    def to_sse(self) -> str:
        payload = self.model_dump_json()
        return f"event: {self.type}\ndata: {payload}\n\n"
