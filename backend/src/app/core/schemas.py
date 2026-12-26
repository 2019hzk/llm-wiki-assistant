from typing import Any

from pydantic import BaseModel, Field


class ErrorResponse(BaseModel):
    """Unified isomorphic error payload across all non-2xx responses."""

    code: str
    message: str
    detail: dict[str, Any] | list[Any] = Field(default_factory=dict)


class PageResult[ItemT](BaseModel):
    """Standard generic pagination wrapper."""

    items: list[ItemT]
    total: int
    page: int
    size: int
