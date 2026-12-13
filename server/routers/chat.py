import asyncio
import json
import uuid

from fastapi import APIRouter, BackgroundTasks, HTTPException
from fastapi.responses import StreamingResponse

from core.llm import llm_response, llm_stream
from core.search import search_keywords
from core.rag import search_exchange, store_exchange, delete_exchanges
from core.utils import maybe_compress
from models.context import Chat, Context
from schema.chat import (
    ChatDeleteResponse,
    ChatDetail,
    ChatRequest,
    ChatResponse,
    ChatSummary,
    ChatUpdate,
)

router = APIRouter(tags=["chat"])

SYSTEM_PROMPT = "Be skeptical, logical, and brutally honest. Challenge my assumptions, prioritize facts over agreement, and be harsh but fair. Avoid unnecessary repetition and get straight to the point. Talk in english."
COMPRESS_EVERY = 10  # compress when this many unsummarized rows accumulate
KEEP_RAW = 4         # always keep this many recent exchanges unsummarized


async def resolve_chat(chat_id: uuid.UUID | None, query: str) -> Chat:
    if chat_id is not None:
        chat = await Chat.get_or_none(uuid=chat_id)
        if not chat:
            raise HTTPException(404, "chat not found")
        return chat
    return await Chat.create(
        title=query[:50],
        created_by="user",
        updated_by="user",
    )


async def build_messages(chat: Chat, query: str) -> list[dict]:
    watermark = chat.last_summarized_context_id or 0
    rows = await Context.filter(
        chat=chat, id__gt=watermark
    ).order_by("id")

    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    if chat.summary:
        messages.append(
            {"role": "system", "content": f"Conversation summary so far:\n{chat.summary}"}
        )
    for row in rows:
        if row.question and row.answer:
            messages.append({"role": "user", "content": row.question})
            messages.append({"role": "assistant", "content": row.answer})
    vec_ids = await asyncio.to_thread(search_exchange, query, chat.id, 15)
    kw_ids = await search_keywords(query, chat_id=chat.id, k=15)
    candidate_ids = vec_ids + [i for i in kw_ids if i not in vec_ids]
    hits = await Context.filter(id__in=candidate_ids, chat=chat)
    hits = sorted(hits, key=lambda r: candidate_ids.index(r.id))[:10]

    if hits:
        block = "\n".join(f"Q: {r.question}\nA: {r.answer}" for r in hits)
        messages.append({
            "role": "system",
            "content": f"Relevant earlier exchanges:\n{block}",
        })

    messages.append({"role": "user", "content": query})
    return messages


async def save_exchange(chat: Chat, query: str, answer: str, used: int):
    ctx = await Context.create(
        chat=chat,
        question=query,
        answer=answer,
        tokens=used,
        created_by="user",
        updated_by="user",
    )
    chat.tokens = (chat.tokens or 0) + used
    await chat.save()
    await asyncio.to_thread(store_exchange, ctx.id, chat.id, query, answer)


@router.post("/chat", response_model=ChatResponse)
async def chat(body: ChatRequest, background_tasks: BackgroundTasks):
    """Send a message. Omit chat_id to start a new conversation."""
    chat = await resolve_chat(body.chat_id, body.query)
    messages = await build_messages(chat, body.query)

    answer, used = await llm_response(messages)
    await save_exchange(chat, body.query, answer, used)
    background_tasks.add_task(maybe_compress, chat, COMPRESS_EVERY, KEEP_RAW)

    return {"chat_id": str(chat.uuid), "answer": answer}


@router.post("/chat/stream")
async def chat_stream(body: ChatRequest, background_tasks: BackgroundTasks):
    """Same as /chat but streams answer tokens via SSE."""
    chat = await resolve_chat(body.chat_id, body.query)
    messages = await build_messages(chat, body.query)

    async def events():
        parts = []
        usage = 0
        async for ev in llm_stream(messages):
            if "token" in ev:
                parts.append(ev["token"])
                yield f"data: {json.dumps({'token': ev['token']})}\n\n"
            else:
                usage = ev["usage"]

        answer = "".join(parts)
        await save_exchange(chat, body.query, answer, usage)
        background_tasks.add_task(maybe_compress, chat, COMPRESS_EVERY, KEEP_RAW)
        yield f"data: {json.dumps({'chat_id': str(chat.uuid), 'done': True})}\n\n"

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/chats", response_model=list[ChatSummary])
async def list_chats():
    """List all conversations, most recently updated first."""
    chats = await Chat.all().order_by("-updated_at").prefetch_related("contexts")
    return [
        {
            "chat_id": str(chat.uuid),
            "title": chat.title,
            "tokens": chat.tokens,
            "message_count": len(chat.contexts),
            "updated_at": chat.updated_at.isoformat(),
        }
        for chat in chats
    ]


@router.get("/chat/{chat_uuid}", response_model=ChatDetail)
async def get_chat(chat_uuid: uuid.UUID):
    """Get a conversation with its full message history."""
    chat = await Chat.get_or_none(uuid=chat_uuid)
    if not chat:
        raise HTTPException(404, "chat not found")
    rows = await Context.filter(chat=chat).order_by("id")
    messages = [
        msg
        for row in rows
        for msg in (
            {"role": "user", "content": row.question},
            {"role": "assistant", "content": row.answer},
        )
    ]
    return {
        "chat_id": str(chat.uuid),
        "title": chat.title,
        "tokens": chat.tokens,
        "message_count": len(rows),
        "updated_at": chat.updated_at.isoformat(),
        "messages": messages,
    }


@router.patch("/chat/{chat_uuid}", response_model=ChatSummary)
async def update_chat(chat_uuid: uuid.UUID, body: ChatUpdate):
    """Rename a conversation."""
    chat = await Chat.get_or_none(uuid=chat_uuid)
    if not chat:
        raise HTTPException(404, "chat not found")
    chat.title = body.title
    chat.updated_by = "user"
    await chat.save()
    await chat.fetch_related("contexts")
    return {
        "chat_id": str(chat.uuid),
        "title": chat.title,
        "tokens": chat.tokens,
        "message_count": len(chat.contexts),
        "updated_at": chat.updated_at.isoformat(),
    }


@router.delete("/chat/{chat_uuid}", response_model=ChatDeleteResponse)
async def delete_chat(chat_uuid: uuid.UUID):
    """Delete a conversation and all its messages."""
    chat = await Chat.get_or_none(uuid=chat_uuid)
    if not chat:
        raise HTTPException(404, "chat not found")
    context_ids = await Context.filter(chat=chat).values_list("id", flat=True)
    await asyncio.to_thread(delete_exchanges, list(context_ids))
    await Context.filter(chat=chat).delete()
    await chat.delete()
    return {"chat_id": str(chat_uuid), "deleted": True}
