import asyncio
from collections.abc import AsyncIterator
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agents.harness.events import AgentStreamEvent
from app.agents.harness.runner import AgentRunOutcome, DisconnectCheck
from app.agents.workflows.ask.workflow import AskWorkflow, CompletionHook
from app.core.database import utcnow
from app.core.exceptions import ValidationDomainError
from app.modules.capture.service import CaptureService
from app.modules.conversations.models import Conversation, Message
from app.modules.conversations.repository import ConversationRepository, MessageRepository
from app.modules.conversations.schemas import (
    AskCitation,
    AskRequest,
    AskResponse,
    ConversationDetailResponse,
    ConversationSummary,
    DeleteConversationResponse,
    MessageItem,
    WritebackRequest,
    WritebackResponse,
)
from app.modules.settings.schemas import RuntimeConfig
from app.modules.settings.service import SettingsService
from app.modules.wiki.service import WikiService


def _serialize_conversation(conv: Conversation) -> ConversationSummary:
    return ConversationSummary(
        id=conv.id,
        title=conv.title,
        status=conv.status,
        created_at=conv.created_at.isoformat(),
        updated_at=conv.updated_at.isoformat(),
    )


def _serialize_message(msg: Message) -> MessageItem:
    citations = [AskCitation.model_validate(item) for item in (msg.citations_json or [])]
    return MessageItem(
        id=msg.id,
        role=msg.role,
        content=msg.content,
        status=msg.status,
        citations=citations,
        token_usage=msg.token_usage_json,
        created_at=msg.created_at.isoformat(),
    )


class ConversationService:
    """Service owning conversations, messages, streaming Q&A, and QA writeback."""

    def __init__(
        self,
        settings_service: SettingsService | None = None,
        wiki_service: WikiService | None = None,
        capture_service: CaptureService | None = None,
        ask_workflow: AskWorkflow | None = None,
    ) -> None:
        self._settings = settings_service or SettingsService()
        self._wiki = wiki_service or WikiService(self._settings)
        self._capture = capture_service or CaptureService(self._settings, self._wiki)
        self._ask_workflow = ask_workflow or AskWorkflow()

    async def list_conversations(
        self, session: AsyncSession, *, limit: int = 50
    ) -> list[ConversationSummary]:
        rows = await ConversationRepository(session).list_recent(limit=limit)
        return [_serialize_conversation(r) for r in rows]

    async def create_conversation(
        self, session: AsyncSession, *, title: str | None = None
    ) -> ConversationSummary:
        clean_title = (title or "").strip()[:200] or "新对话"
        conv = await ConversationRepository(session).add(Conversation(title=clean_title))
        await session.commit()
        return _serialize_conversation(conv)

    async def get_conversation(
        self, session: AsyncSession, *, conversation_id: UUID
    ) -> ConversationDetailResponse:
        conv = await ConversationRepository(session).get_with_messages(conversation_id)
        return ConversationDetailResponse(
            **_serialize_conversation(conv).model_dump(),
            messages=[_serialize_message(m) for m in conv.messages],
        )

    async def delete_conversation(
        self, session: AsyncSession, *, conversation_id: UUID
    ) -> DeleteConversationResponse:
        repo = ConversationRepository(session)
        conv = await repo.get_or_raise(conversation_id)
        await repo.delete(conv)
        await session.commit()
        return DeleteConversationResponse(status="deleted", id=conversation_id)

    async def prepare_ask_turn(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        payload: AskRequest,
    ) -> tuple[RuntimeConfig, str, list[dict[str, str]], UUID | None]:
        question = payload.question.strip()
        if not question:
            raise ValidationDomainError("问题不能为空")
        async with session_factory() as session:
            cfg = await self._settings.get_runtime_config(session)
            if not cfg.llm_api_key:
                raise ValidationDomainError(
                    "尚未配置 LLM API Key，请先在「系统设置」填写模型配置。"
                )
            history_turns = await self._resolve_history_and_save_user(
                session, payload=payload, question=question
            )
            await session.commit()
        return cfg, question, history_turns, payload.conversation_id

    async def ask_question(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        payload: AskRequest,
    ) -> AskResponse:
        cfg, question, history_turns, conv_id = await self.prepare_ask_turn(
            session_factory, payload=payload
        )
        outcome = await self._ask_workflow.run_ask(
            session_factory=session_factory,
            cfg=cfg,
            question=question,
            history_turns=history_turns,
            conversation_id=conv_id,
            on_finish=self._make_persist_hook(session_factory, conv_id),
        )
        return AskResponse(
            answer=outcome.answer,
            citations=[AskCitation.model_validate(c) for c in outcome.citations],
            token_usage=outcome.token_usage.to_dict(),
            conversation_id=conv_id,
        )

    def stream_ask_events(
        self,
        *,
        session_factory: async_sessionmaker[AsyncSession],
        cfg: RuntimeConfig,
        question: str,
        history_turns: list[dict[str, str]],
        conversation_id: UUID | None,
        is_disconnected: DisconnectCheck,
    ) -> AsyncIterator[AgentStreamEvent]:
        return self._ask_workflow.stream_ask(
            session_factory=session_factory,
            cfg=cfg,
            question=question,
            history_turns=history_turns,
            conversation_id=conversation_id,
            is_disconnected=is_disconnected,
            on_finish=self._make_persist_hook(session_factory, conversation_id),
        )

    async def writeback_qa(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        payload: WritebackRequest,
        vault_lock: asyncio.Lock,
    ) -> WritebackResponse:
        if not payload.answer.strip():
            raise ValidationDomainError("沉淀内容不能为空")
        title = (payload.title or "").strip() or f"问答沉淀：{payload.question.strip()[:28]}"
        md_content = (
            f"# {title}\n\n"
            f"## 原始问题\n{payload.question.strip()}\n\n"
            f"## 沉淀结论\n{payload.answer.strip()}\n"
        )
        job = await self._capture.save_raw_and_enqueue(
            session_factory,
            title=title,
            content=md_content,
            source_type="qa",
            vault_lock=vault_lock,
        )
        return WritebackResponse(
            job_id=job.id,
            raw_path=job.raw_path,
            title=title,
            status=job.status,
        )

    def _make_persist_hook(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        conversation_id: UUID | None,
    ) -> CompletionHook | None:
        if conversation_id is None:
            return None

        async def _persist(outcome: AgentRunOutcome) -> None:
            await self._persist_assistant_reply(
                session_factory,
                conversation_id=conversation_id,
                outcome=outcome,
            )

        return _persist

    async def _resolve_history_and_save_user(
        self,
        session: AsyncSession,
        *,
        payload: AskRequest,
        question: str,
    ) -> list[dict[str, str]]:
        if payload.conversation_id is None:
            return [
                {"role": t.role, "content": t.content[:3000]}
                for t in (payload.history or [])[-6:]
                if t.role in ("user", "assistant") and t.content.strip()
            ]
        conv = await ConversationRepository(session).get_or_raise(payload.conversation_id)
        recent = await MessageRepository(session).list_recent_messages(
            payload.conversation_id, limit=6
        )
        turns = [
            {"role": m.role, "content": m.content[:3000]}
            for m in recent
            if m.role in ("user", "assistant") and m.content.strip()
        ]
        if conv.title == "新对话":
            conv.title = question[:40]
        conv.updated_at = utcnow()
        await MessageRepository(session).add(
            Message(conversation_id=conv.id, role="user", content=question, status="completed")
        )
        return turns

    async def _persist_assistant_reply(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        conversation_id: UUID,
        outcome: AgentRunOutcome,
    ) -> None:
        async with session_factory() as session:
            conv = await ConversationRepository(session).get(conversation_id)
            if conv is None:
                return
            conv.updated_at = utcnow()
            await MessageRepository(session).add(
                Message(
                    conversation_id=conversation_id,
                    role="assistant",
                    content=outcome.answer,
                    status=outcome.status,
                    citations_json=outcome.citations,
                    token_usage_json=outcome.token_usage.to_dict(),
                )
            )
            await session.commit()
