from fastapi import APIRouter, Depends

from app.api.deps import require_authenticated_user
from app.api.health import ReadyStatus, health_ready
from app.api.health import router as health_router
from app.modules.auth.router import router as auth_router
from app.modules.capture.router import router as capture_router
from app.modules.conversations.router import router as conversations_router
from app.modules.history.router import router as history_router
from app.modules.lint.router import router as lint_router
from app.modules.settings.router import router as settings_router
from app.modules.videos.router import router as videos_router
from app.modules.voice.router import router as voice_router
from app.modules.wiki.router import router as wiki_router

DOMAIN_ROUTERS: tuple[APIRouter, ...] = (
    settings_router,
    wiki_router,
    history_router,
    capture_router,
    videos_router,
    voice_router,
    lint_router,
    conversations_router,
)


def build_v1_router() -> APIRouter:
    router = APIRouter(prefix="/api/v1")
    router.include_router(health_router)
    router.include_router(auth_router)
    protected_deps = [Depends(require_authenticated_user)]
    for sub in DOMAIN_ROUTERS:
        router.include_router(sub, dependencies=protected_deps)
    return router


def build_legacy_api_router() -> APIRouter:
    """Transitional /api/* alias keeping existing frontend working until Phase 4 cutover."""
    router = APIRouter(prefix="/api", include_in_schema=False)
    router.add_api_route(
        "/health",
        health_ready,
        methods=["GET"],
        response_model=ReadyStatus,
        include_in_schema=False,
    )
    router.include_router(auth_router, include_in_schema=False)
    protected_deps = [Depends(require_authenticated_user)]
    for sub in DOMAIN_ROUTERS:
        router.include_router(sub, dependencies=protected_deps, include_in_schema=False)
    return router


v1_router = build_v1_router()
legacy_api_router = build_legacy_api_router()
