import uuid

from pydantic import BaseModel

from schema.persona import ChatPersonaInfo


class ChatRequest(BaseModel):
    query: str
    chat_id: uuid.UUID | None = None
    debug: bool = False
    think: bool = False
    model: str | None = None
    persona_id: int | None = None  # force a persona; persists as the chat's persona
    images: list[str] | None = None  # base64-encoded images for vision models


class ChatSummary(BaseModel):
    chat_id: str
    title: str
    tokens: int
    message_count: int
    updated_at: str


class WebImageInfo(BaseModel):
    url: str
    alt: str


class Message(BaseModel):
    role: str
    content: str
    id: int | None = None  # context row id, user messages only — pagination cursor
    images: list[str] | None = None  # data-URLs, user messages only
    persona_name: str | None = None  # assistant messages: which persona replied
    persona_avatar_url: str | None = None  # avatar image URL, if the persona has one
    web_images: list[WebImageInfo] | None = None  # assistant messages: evidence images from linked pages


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
    has_more: bool = False  # older exchanges exist beyond this page
    segments: list[SegmentInfo]
    persona: ChatPersonaInfo | None  # the chat's persona


class ChatUpdate(BaseModel):
    title: str


class ChatDeleteResponse(BaseModel):
    chat_id: str
    deleted: bool
