import asyncio
import uuid

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.llm import llm_response
from core.search import search_keywords
from core.rag import search_exchange, store_exchange
from models.context import Chat, Context

router = APIRouter()

SYSTEM_PROMPT = "Be skeptical, logical, and brutally honest. Challenge my assumptions, prioritize facts over agreement, and be harsh but fair. Avoid unnecessary repetition and get straight to the point. Talk in english."
COMPRESS_EVERY = 10  # compress when this many unsummarized rows accumulate
KEEP_RAW = 4         # always keep this many recent exchanges unsummarized


class ChatRequest(BaseModel):
    query: str
    chat_id: uuid.UUID | None = None


@router.post("/chat")
async def chat(body: ChatRequest):
    if body.chat_id is not None:
        chat = await Chat.get_or_none(uuid=body.chat_id)
        if not chat:
            raise HTTPException(404, "chat not found")
    else:
        chat = await Chat.create(
            title=body.query[:50],
            created_by="user",
            updated_by="user",
        )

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
    vec_ids = await asyncio.to_thread(search_exchange, body.query, k=15)
    kw_ids = await search_keywords(body.query, chat_id=chat.id, k=15)
    candidate_ids = vec_ids + [i for i in kw_ids if i not in vec_ids]
    hits = await Context.filter(id__in=candidate_ids, chat=chat)
    hits = sorted(hits, key=lambda r: candidate_ids.index(r.id))[:10]

    if hits:
        block = "\n".join(f"Q: {r.question}\nA: {r.answer}" for r in hits)
        messages.append({
            "role": "system",
            "content": f"Relevant earlier exchanges:\n{block}",
        })

    messages.append({"role": "user", "content": body.query})

    answer = await llm_response(messages)

    ctx = await Context.create(
        chat=chat,
        question=body.query,
        answer=answer,
        created_by="user",
        updated_by="user",
    )
    await asyncio.to_thread(store_exchange, ctx.id, body.query, answer)

    await maybe_compress(chat)

    return {"chat_id": str(chat.uuid), "answer": answer}


async def maybe_compress(chat: Chat):
    watermark = chat.last_summarized_context_id or 0
    unsummarized = await Context.filter(
        chat=chat, id__gt=watermark
    ).order_by("id")

    if len(unsummarized) < COMPRESS_EVERY:
        return

    to_compress = unsummarized[:-KEEP_RAW]
    if not to_compress:
        return

    old_text = "\n".join(
        f"Q: {r.question}\nA: {r.answer}" for r in to_compress
    )
    summary = await llm_response([
        {
            "role": "system",
            "content": (
                "Compress conversation history into a brief summary. "
                "Preserve user goals, facts, decisions, names, and open questions. "
                "Be concise."
            ),
        },
        {
            "role": "user",
            "content": (
                f"Previous summary:\n{chat.summary or '(none)'}\n\n"
                f"New exchanges:\n{old_text}\n\n"
                "Write the updated summary."
            ),
        },
    ])

    chat.summary = summary
    chat.last_summarized_context_id = to_compress[-1].id
    await chat.save()
