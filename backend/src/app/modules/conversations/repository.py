from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import desc, select
from sqlalchemy.orm import selectinload

from app.core.database import BaseRepository
from app.core.exceptions import NotFoundError
from app.modules.conversations.models import Conversation, Message


class ConversationRepository(BaseRepository[Conversation]):
    model = Conversation

    async def list_recent(self, *, limit: int = 50) -> Sequence[Conversation]:
        stmt = select(Conversation).order_by(desc(Conversation.updated_at)).limit(limit)
        return (await self.session.execute(stmt)).scalars().all()

    async def get_with_messages(self, conversation_id: UUID) -> Conversation:
        stmt = (
            select(Conversation)
            .where(Conversation.id == conversation_id)
            .options(selectinload(Conversation.messages))
        )
        entity = (await self.session.execute(stmt)).scalar_one_or_none()
        if entity is None:
            raise NotFoundError(f"Conversation({conversation_id}) 不存在")
        return entity


class MessageRepository(BaseRepository[Message]):
    model = Message

    async def list_recent_messages(
        self, conversation_id: UUID, *, limit: int = 12
    ) -> Sequence[Message]:
        stmt = (
            select(Message)
            .where(Message.conversation_id == conversation_id)
            .order_by(desc(Message.created_at))
            .limit(limit)
        )
        rows = (await self.session.execute(stmt)).scalars().all()
        return list(reversed(rows))
