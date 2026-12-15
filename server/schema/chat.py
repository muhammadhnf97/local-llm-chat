import uuid

from pydantic import BaseModel


class ChatRequest(BaseModel):
    query: str
    chat_id: uuid.UUID | None = None
    debug: bool = False


class ChatResponse(BaseModel):
    chat_id: str
    answer: str


class ChatSummary(BaseModel):
    chat_id: str
    title: str
    tokens: int
    message_count: int
    updated_at: str


class Message(BaseModel):
    role: str
    content: str


class ChatDetail(BaseModel):
    chat_id: str
    title: str
    tokens: int
    message_count: int
    updated_at: str
    messages: list[Message]


class ChatUpdate(BaseModel):
    title: str


class ChatDeleteResponse(BaseModel):
    chat_id: str
    deleted: bool
