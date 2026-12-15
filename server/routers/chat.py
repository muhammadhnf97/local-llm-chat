import asyncio
import json
import re
import uuid

from fastapi import APIRouter, BackgroundTasks, HTTPException
from fastapi.responses import StreamingResponse

from core.embed import embed
from core.llm import llm_response, llm_stream
from core.search import search_keywords
from core.rag import search_exchange, store_exchange, delete_exchanges
from core.utils import INDEX_SKIP_RE, ORIENTATION_RE, maybe_compress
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

SYSTEM_PROMPT = (
    "Adopt a skeptical, logical, and brutally honest. Challenge my assumptions, "
    "prioritize facts over agreement, and be harsh but fair. Avoid unnecessary "
    "repetition and get straight to the point. Talk in english. "
    "The conversation may shift topics: carry forward only context relevant "
    "to my current message, and do not force earlier topics into unrelated "
    "questions. If I move on from a subject, follow my lead. "
    "You have no internet access and a knowledge cutoff; for time-sensitive "
    "information, state what you know and its date, and recommend verifying. "
    "You can see this conversation's stored history in the provided context; "
    "answer only from it, and say so plainly if it is insufficient."
)
COMPRESS_EVERY = 10  # compress when this many unsummarized rows accumulate
KEEP_RAW = 4         # always keep this many recent exchanges unsummarized
SUMMARY_SIM_THRESHOLD = 0.5  # min cosine sim to inject chat summary
MAX_EXCHANGE_CHARS = 1200    # cap Q+A text injected per raw-tail exchange
MAX_HIT_CHARS = 800          # cap Q+A text injected per RAG hit

# chat_id -> (summary_text, embedding); re-embeds only when summary changes
_summary_vec_cache: dict[int, tuple[str, list[float]]] = {}


def cosine_sim(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = sum(x * x for x in a) ** 0.5
    nb = sum(x * x for x in b) ** 0.5
    return dot / (na * nb) if na and nb else 0.0


async def summary_vec(chat: Chat) -> list[float] | None:
    """Embedding of chat.summary, cached until the summary text changes."""
    if not chat.summary:
        return None
    cached = _summary_vec_cache.get(chat.id)
    if cached and cached[0] == chat.summary:
        return cached[1]
    vec = await asyncio.to_thread(embed, chat.summary)
    _summary_vec_cache[chat.id] = (chat.summary, vec)
    return vec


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


async def build_messages(chat: Chat, query: str) -> tuple[list[dict], dict]:
    """Assemble the prompt; also return a structured debug description of
    which sections were injected and why."""
    watermark = chat.last_summarized_context_id or 0
    rows = await Context.filter(
        chat=chat, id__gt=watermark
    ).order_by("id")

    messages = [{"role": "system", "content": SYSTEM_PROMPT}]

    query_vec = await asyncio.to_thread(embed, query)
    sum_vec = await summary_vec(chat)
    is_orientation = bool(ORIENTATION_RE.search(query))
    sim = cosine_sim(query_vec, sum_vec) if sum_vec else None

    summary_debug = {
        "injected": False,
        "reason": "no summary yet",
        "similarity": round(sim, 3) if sim is not None else None,
        "threshold": SUMMARY_SIM_THRESHOLD,
        "orientation_match": is_orientation,
        "text": None,
    }
    if sum_vec:
        if is_orientation:
            reason = "orientation question"
        elif sim >= SUMMARY_SIM_THRESHOLD:
            reason = "similarity"
        else:
            reason = "below threshold"
        summary_debug["reason"] = reason
        if is_orientation or sim >= SUMMARY_SIM_THRESHOLD:
            summary_debug["injected"] = True
            summary_debug["text"] = chat.summary
            messages.append(
                {"role": "system", "content": f"Conversation summary so far:\n{chat.summary}"}
            )
            if is_orientation:
                messages.append(
                    {
                        "role": "system",
                        "content": (
                            "The user is asking what you remember about this "
                            "conversation. The summary and exchanges above ARE "
                            "your memory — answer only from them, and say so "
                            "plainly if they are insufficient."
                        ),
                    }
                )
                summary_debug["counter_instruction"] = True

    tail_debug = []
    for row in rows:
        if row.question and row.answer:
            q, a = row.question[:MAX_EXCHANGE_CHARS], row.answer[:MAX_EXCHANGE_CHARS]
            messages.append({"role": "user", "content": q})
            messages.append({"role": "assistant", "content": a})
            tail_debug.append({"question": q, "answer": a})

    vec_ids = await asyncio.to_thread(search_exchange, query_vec, chat.id, 15)
    kw_ids = await search_keywords(query, chat_id=chat.id, k=15)
    candidate_ids = vec_ids + [i for i in kw_ids if i not in vec_ids]
    hits = await Context.filter(id__in=candidate_ids, chat=chat, id__lte=watermark)
    hits = sorted(hits, key=lambda r: candidate_ids.index(r.id))[:6]

    rag_debug = {
        "vector_candidates": len(vec_ids),
        "keyword_candidates": len(kw_ids),
        "merged": len(candidate_ids),
        "shown": len(hits),
        "exchanges": [],
    }
    if hits:
        block = "\n".join(
            f"Q: {r.question[:MAX_HIT_CHARS]}\nA: {r.answer[:MAX_HIT_CHARS]}"
            for r in hits
        )
        messages.append({
            "role": "system",
            "content": f"Relevant earlier exchanges:\n{block}",
        })
        for r in hits:
            rag_debug["exchanges"].append({
                "question": r.question[:MAX_HIT_CHARS],
                "answer": r.answer[:MAX_HIT_CHARS],
            })

    messages.append({"role": "user", "content": query})
    debug = {
        "system_prompt": SYSTEM_PROMPT,
        "summary": summary_debug,
        "raw_tail": tail_debug,
        "rag": rag_debug,
        "question": query,
    }
    return messages, debug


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
    if not INDEX_SKIP_RE.search(query):
        await asyncio.to_thread(store_exchange, ctx.id, chat.id, query, answer)


@router.post("/chat", response_model=ChatResponse)
async def chat(body: ChatRequest, background_tasks: BackgroundTasks):
    """Send a message. Omit chat_id to start a new conversation."""
    chat = await resolve_chat(body.chat_id, body.query)
    messages, _ = await build_messages(chat, body.query)

    answer, used = await llm_response(messages)
    await save_exchange(chat, body.query, answer, used)
    background_tasks.add_task(maybe_compress, chat, COMPRESS_EVERY, KEEP_RAW)

    return {"chat_id": str(chat.uuid), "answer": answer}


@router.post("/chat/stream")
async def chat_stream(body: ChatRequest, background_tasks: BackgroundTasks):
    """Same as /chat but streams answer tokens via SSE."""
    chat = await resolve_chat(body.chat_id, body.query)
    messages, debug = await build_messages(chat, body.query)

    async def events():
        if body.debug:
            yield f"data: {json.dumps({'debug': debug})}\n\n"
        parts = []
        usage = 0
        prompt_tokens = 0
        completion_tokens = 0
        async for ev in llm_stream(messages):
            if "token" in ev:
                parts.append(ev["token"])
                yield f"data: {json.dumps({'token': ev['token']})}\n\n"
            else:
                usage = ev["usage"]
                prompt_tokens = ev["prompt_tokens"]
                completion_tokens = ev["completion_tokens"]

        answer = "".join(parts)
        await save_exchange(chat, body.query, answer, usage)
        background_tasks.add_task(maybe_compress, chat, COMPRESS_EVERY, KEEP_RAW)
        if body.debug:
            yield f"data: {json.dumps({'debug_usage': {'prompt': prompt_tokens, 'completion': completion_tokens, 'total': usage}})}\n\n"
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
