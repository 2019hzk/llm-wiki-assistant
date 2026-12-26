import structlog
from fastapi import APIRouter, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import text

from app.api.deps import DbSession

logger = structlog.get_logger(__name__)
router = APIRouter(tags=["health"])


class LiveStatus(BaseModel):
    status: str


class DatabaseProbe(BaseModel):
    ok: bool
    message: str


class ReadyStatus(BaseModel):
    status: str
    database: DatabaseProbe


@router.get("/health/live", response_model=LiveStatus)
async def health_live() -> LiveStatus:
    """Lightweight liveness probe confirming the web process is responsive."""
    return LiveStatus(status="ok")


@router.get("/health/ready", response_model=ReadyStatus)
async def health_ready(session: DbSession) -> ReadyStatus | JSONResponse:
    """Readiness probe verifying PostgreSQL connectivity via SELECT 1."""
    try:
        await session.execute(text("SELECT 1"))
        return ReadyStatus(status="ok", database=DatabaseProbe(ok=True, message="ok"))
    except Exception as exc:
        logger.warning("health_ready_failed", error=str(exc))
        payload = ReadyStatus(status="degraded", database=DatabaseProbe(ok=False, message=str(exc)))
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=payload.model_dump(),
        )
