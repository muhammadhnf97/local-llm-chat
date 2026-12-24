import uuid

from pydantic import BaseModel


class ChatRequest(BaseModel):
    query: str
    chat_id: uuid.UUID | None = None
    debug: bool = False
    think: bool = False
    model: str | None = None
    images: list[str] | None = None  # base64-encoded images for vision models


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
    images: list[str] | None = None  # data-URLs, user messages only


class SegmentInfo(BaseModel):
    start_id: int
    end_id: int
    start_idx: int  # ordinal of start_id among this chat's exchanges
    end_idx: int
    start_time: str  # created_at of the segment's first exchange
    summary: str
    created_at: str


class ChatDetail(BaseModel):
    chat_id: str
    title: str
    tokens: int
    message_count: int
    updated_at: str
    messages: list[Message]
    segments: list[SegmentInfo]


class ChatUpdate(BaseModel):
    title: str


class ChatDeleteResponse(BaseModel):
    chat_id: str
    deleted: bool
