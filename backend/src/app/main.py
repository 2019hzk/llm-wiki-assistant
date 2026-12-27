import structlog
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import __version__
from app.api.health import router as health_router
from app.api.v1_router import legacy_api_router, v1_router
from app.core.config import get_settings
from app.core.exceptions import register_exception_handlers
from app.core.lifespan import build_app_lifespan
from app.core.logging import RequestIdMiddleware, configure_logging
from app.modules.capture.service import CaptureService
from app.modules.videos.service import VideoService

logger = structlog.get_logger(__name__)


async def _recover_stranded_tasks(
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    """Reset jobs/videos left mid-flight by an abrupt process restart."""
    async with session_factory() as session:
        jobs_reset = await CaptureService().recover_stranded_jobs(session)
        videos_reset = await VideoService().recover_stranded_videos(session)
    if jobs_reset or videos_reset:
        logger.warning(
            "recovered_stranded_tasks",
            ingest_jobs_reset=jobs_reset,
            videos_reset=videos_reset,
        )


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(debug=settings.debug, log_level=settings.log_level)

    app = FastAPI(
        title="LLM Wiki Assistant API",
        version=__version__,
        lifespan=build_app_lifespan(startup_hooks=(_recover_stranded_tasks,)),
    )
    app.add_middleware(RequestIdMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_exception_handlers(app)
    app.include_router(health_router)
    app.include_router(v1_router)
    app.include_router(legacy_api_router)
    return app


app = create_app()
