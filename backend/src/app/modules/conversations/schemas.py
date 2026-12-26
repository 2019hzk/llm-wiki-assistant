from uuid import UUID

from pydantic import BaseModel, Field


class AskHistoryTurn(BaseModel):
    role: str
    content: str


class AskRequest(BaseModel):
    question: str
    history: list[AskHistoryTurn] | None = None
    conversation_id: UUID | None = None


class AskCitation(BaseModel):
    path: str
    title: str
    category: str
    summary: str


class AskResponse(BaseModel):
    answer: str
    citations: list[AskCitation]
    token_usage: dict[str, int]
    conversation_id: UUID | None = None


class WritebackRequest(BaseModel):
    question: str
    answer: str
    title: str | None = None


class WritebackResponse(BaseModel):
    job_id: str
    raw_path: str
    title: str
    status: str


class ConversationCreateRequest(BaseModel):
    title: str | None = None


class ConversationSummary(BaseModel):
    id: UUID
    title: str
    status: str
    created_at: str
    updated_at: str


class MessageItem(BaseModel):
    id: UUID
    role: str
    content: str
    status: str
    citations: list[AskCitation] = Field(default_factory=list)
    token_usage: dict[str, int] | None = None
    created_at: str


class ConversationDetailResponse(ConversationSummary):
    messages: list[MessageItem] = Field(default_factory=list)


class DeleteConversationResponse(BaseModel):
    status: str
    id: UUID
