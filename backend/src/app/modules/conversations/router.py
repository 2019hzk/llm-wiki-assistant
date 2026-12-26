from collections.abc import AsyncIterator
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Query, Request
from fastapi.responses import StreamingResponse

from app.api.deps import DbSession, SessionFactory, VaultWriteLock
from app.modules.capture.service import CaptureService
from app.modules.conversations.schemas import (
    AskRequest,
    AskResponse,
    ConversationCreateRequest,
    ConversationDetailResponse,
    ConversationSummary,
    DeleteConversationResponse,
    WritebackRequest,
    WritebackResponse,
)
from app.modules.conversations.service import ConversationService

router = APIRouter(tags=["conversations"])
_capture_service = CaptureService()
_service = ConversationService(capture_service=_capture_service)

SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


@router.post("/ask", response_model=AskResponse)
async def ask_wiki(
    req: AskRequest,
    session_factory: SessionFactory,
) -> AskResponse:
    return await _service.ask_question(session_factory, payload=req)


@router.post("/ask/stream", response_model=None)
async def ask_wiki_stream(
    req: AskRequest,
    request: Request,
    session_factory: SessionFactory,
) -> StreamingResponse:
    cfg, question, history_turns, conv_id = await _service.prepare_ask_turn(
        session_factory, payload=req
    )

    async def _sse_generator() -> AsyncIterator[str]:
        async for event in _service.stream_ask_events(
            session_factory=session_factory,
            cfg=cfg,
            question=question,
            history_turns=history_turns,
            conversation_id=conv_id,
            is_disconnected=request.is_disconnected,
        ):
            yield event.to_sse()

    return StreamingResponse(
        _sse_generator(),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )


@router.post("/ask/writeback", response_model=WritebackResponse)
async def writeback_qa(
    req: WritebackRequest,
    background_tasks: BackgroundTasks,
    session_factory: SessionFactory,
    vault_lock: VaultWriteLock,
) -> WritebackResponse:
    res = await _service.writeback_qa(session_factory, payload=req, vault_lock=vault_lock)
    background_tasks.add_task(
        _capture_service.run_ingest,
        session_factory,
        job_id=res.job_id,
        vault_lock=vault_lock,
    )
    return res


@router.get("/conversations", response_model=list[ConversationSummary])
async def list_conversations(
    session: DbSession,
    limit: int = Query(default=50, ge=1, le=200),
) -> list[ConversationSummary]:
    return await _service.list_conversations(session, limit=limit)


@router.post("/conversations", response_model=ConversationSummary)
async def create_conversation(
    req: ConversationCreateRequest,
    session: DbSession,
) -> ConversationSummary:
    return await _service.create_conversation(session, title=req.title)


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailResponse)
async def get_conversation(
    conversation_id: UUID,
    session: DbSession,
) -> ConversationDetailResponse:
    return await _service.get_conversation(session, conversation_id=conversation_id)


@router.delete("/conversations/{conversation_id}", response_model=DeleteConversationResponse)
async def delete_conversation(
    conversation_id: UUID,
    session: DbSession,
) -> DeleteConversationResponse:
    return await _service.delete_conversation(session, conversation_id=conversation_id)
