from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from core.llm import llm_response
from database.db import register_db
from models.context import Context, Conversation
from models.traffic import Traffic

app = FastAPI()

register_db(app)

SYSTEM_PROMPT = "You are a skeptical, logical and harsh but fair assistant."
COMPRESS_EVERY = 10  # compress when this many unsummarized rows accumulate
KEEP_RAW = 4         # always keep this many recent exchanges unsummarized


class ChatRequest(BaseModel):
    query: str
    conversation_id: int | None = None


@app.get("/")
def read_root():
    return {"Hello": "World"}


@app.post("/chat")
async def chat(body: ChatRequest):
    if body.conversation_id is not None:
        conv = await Conversation.get_or_none(id=body.conversation_id)
        if not conv:
            raise HTTPException(404, "conversation not found")
    else:
        conv = await Conversation.create(
            title=body.query[:50],
            created_by="user",
            updated_by="user",
        )

    watermark = conv.last_summarized_context_id or 0
    rows = await Context.filter(
        conversation=conv, id__gt=watermark
    ).order_by("id")

    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    if conv.summary:
        messages.append(
            {"role": "system", "content": f"Conversation summary so far:\n{conv.summary}"}
        )
    for row in rows:
        if row.question and row.answer:
            messages.append({"role": "user", "content": row.question})
            messages.append({"role": "assistant", "content": row.answer})
    messages.append({"role": "user", "content": body.query})

    answer = await llm_response(messages)

    await Context.create(
        conversation=conv,
        question=body.query,
        answer=answer,
        created_by="user",
        updated_by="user",
    )

    await maybe_compress(conv)

    return {"conversation_id": conv.id, "answer": answer}


async def maybe_compress(conv: Conversation):
    watermark = conv.last_summarized_context_id or 0
    unsummarized = await Context.filter(
        conversation=conv, id__gt=watermark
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
                f"Previous summary:\n{conv.summary or '(none)'}\n\n"
                f"New exchanges:\n{old_text}\n\n"
                "Write the updated summary."
            ),
        },
    ])

    conv.summary = summary
    conv.last_summarized_context_id = to_compress[-1].id
    await conv.save()


@app.get("/traffic")
async def get_traffic():
    check = await Traffic.all()
    if check:
        return check
    return
