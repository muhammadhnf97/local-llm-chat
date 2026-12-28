import asyncio
import json
import re
import uuid

from fastapi import APIRouter, BackgroundTasks, HTTPException
from fastapi.responses import FileResponse, StreamingResponse

from core.embed import try_embed
from core.images import (
    UPLOAD_DIR,
    decode_image,
    delete_upload,
    save_named_upload,
    to_base64,
)
from core.llm import llm_response, llm_stream
from core.search import search_keywords
from core.rag import search_exchange, store_exchange, delete_exchanges
from routers.models import default_model_name
from core.utils import (
    INDEX_SKIP_RE,
    ORIENTATION_RE,
    cosine_sim,
    format_qa,
    maybe_compress,
    persona_names_for,
)
from models.context import Chat, Context
from models.setting import get_setting
from models.image import Image
from models.llm import LLMModel
from models.persona import Persona
from models.segment import Segment
from routers.personas import (
    avatar_url as persona_avatar_url,
    default_persona,
    ensure_personas,
    persona_prompt,
)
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
    "Reply in English. If you are not sure about a fact, say so instead of guessing. "
    "Use earlier context only when it is relevant to my current message, and "
    "never force old topics into unrelated questions. If I move on, follow my lead. "
    "When I ask about our earlier conversation, answer only from the history "
    "provided and say plainly if it is insufficient. "
    "If the answer already exists in the provided context, find another answer as additional of previous answer "
    "For general questions, answer normally from your own knowledge."
)
SEGMENT_SIZE = 10  # compress when this many unsummarized rows accumulate
KEEP_RAW = 4       # always keep this many recent exchanges unsummarized
SUMMARY_SIM_THRESHOLD = 0.5  # min cosine sim to inject chat summary
MAX_EXCHANGE_CHARS = 1200    # cap Q+A text injected per raw-tail exchange
MAX_HIT_CHARS = 800          # cap Q+A text injected per RAG hit
IMAGE_REF_RE = re.compile(
    r"\b(image|images|photo|photos|picture|pictures|pic|pics|"
    r"screenshot|screenshots|gambar|foto)\b",
    re.IGNORECASE,
)
IMAGE_REINJECT_LIMIT = 4     # max recent exchanges whose images get re-sent


# (chat_id, summary_text) -> embedding; texts are immutable so keys never stale
_summary_vec_cache: dict[tuple[int, str], list[float]] = {}


async def summary_vec(chat_id: int, text: str) -> list[float] | None:
    """Embedding of a summary text, cached per (chat, text) pair.
    None when the embedding model is unavailable."""
    key = (chat_id, text)
    if key not in _summary_vec_cache:
        if len(_summary_vec_cache) > 1000:
            _summary_vec_cache.clear()
        _summary_vec_cache[key] = await asyncio.to_thread(try_embed, text)
    return _summary_vec_cache[key]


async def route_persona(
    chat: Chat, forced_id: int | None = None
) -> Persona:
    """The chat's persona: manual override (only while the chat is
    still empty), else the assigned persona, else the builtin fallback.
    Personas are locked once a conversation has messages — a foreign
    voice in the raw tail is indistinguishable from the model's own."""
    fresh = not await Context.exists(chat=chat)
    if forced_id is not None and fresh:
        forced = await Persona.get_or_none(id=forced_id)
        if forced:
            if chat.persona_id != forced.id:
                chat.persona = forced
                await chat.save()
            return forced
    if chat.persona_id:
        p = await Persona.get_or_none(id=chat.persona_id)
        if p:
            return p
    return await default_persona()


async def resolve_chat(chat_id: uuid.UUID | None, query: str) -> Chat:
    if chat_id is not None:
        chat = await Chat.get_or_none(uuid=chat_id)
        if not chat:
            raise HTTPException(404, "chat not found")
        return chat
    await ensure_personas()
    return await Chat.create(
        title=query[:50],
        persona=await default_persona(),
        created_by="user",
        updated_by="user",
    )


async def build_messages(
    chat: Chat,
    query: str,
    persona_prompt: str | None = None,
    images: list[str] | None = None,
) -> tuple[list[dict], dict]:
    """Assemble the prompt; also return a structured debug description of
    which sections were injected and why."""
    segments = await Segment.filter(chat=chat).order_by("end_id")
    legacy_wm = chat.last_summarized_context_id or 0
    seg_wm = segments[-1].end_id if segments else 0
    watermark = max(legacy_wm, seg_wm)
    rows = await Context.filter(
        chat=chat, id__gt=watermark
    ).order_by("id")

    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    if persona_prompt:
        messages.append({"role": "system", "content": persona_prompt})

    query_vec = await asyncio.to_thread(try_embed, query)
    is_orientation = bool(ORIENTATION_RE.search(query))

    # summary candidates: one per compressed segment
    candidates = [
        (f"rows {seg.start_id}-{seg.end_id}", seg.summary)
        for seg in segments
    ]

    injected_summaries = []
    summaries_debug = []
    for label, text in candidates:
        vec = await summary_vec(chat.id, text)
        sim = (
            cosine_sim(query_vec, vec)
            if query_vec is not None and vec is not None
            else 0.0
        )
        if is_orientation:
            reason, inject = "orientation question", True
        elif sim >= SUMMARY_SIM_THRESHOLD:
            reason, inject = "similarity", True
        else:
            reason, inject = "below threshold", False
        summaries_debug.append({
            "label": label,
            "text": text,
            "similarity": round(sim, 3),
            "injected": inject,
            "reason": reason,
        })
        if inject:
            injected_summaries.append(text)

    if injected_summaries:
        header = (
            "Earlier topics in this conversation:"
            if is_orientation
            else "Earlier related context:"
        )
        messages.append(
            {
                "role": "system",
                "content": header + "\n" + "\n".join(
                    f"- {t}" for t in injected_summaries
                ),
            }
        )
        if is_orientation:
            messages.append(
                {
                    "role": "system",
                    "content": (
                        "The user is asking what you remember about this "
                        "conversation. The summaries and exchanges above ARE "
                        "your memory — answer only from them, and say so "
                        "plainly if they are insufficient."
                    ),
                }
            )

    # re-attach images from recent exchanges when the query references them
    row_images: dict[int, list[Image]] = {}
    if IMAGE_REF_RE.search(query) and rows:
        for im in await Image.filter(
            context_id__in=[r.id for r in rows]
        ).order_by("id"):
            row_images.setdefault(im.context_id, []).append(im)
    img_row_ids = {
        r.id for r in rows if r.id in row_images
    } if row_images else set()
    # keep only the most recent IMAGE_REINJECT_LIMIT exchanges
    seen = 0
    for r in reversed(rows):
        if r.id in img_row_ids:
            seen += 1
            if seen > IMAGE_REINJECT_LIMIT:
                img_row_ids.discard(r.id)

    tail_debug = []
    tail_names = await persona_names_for(rows)
    for row in rows:
        if row.question and row.answer:
            q, a = row.question[:MAX_EXCHANGE_CHARS], row.answer[:MAX_EXCHANGE_CHARS]
            user_msg: dict = {"role": "user", "content": q}
            if row.id in img_row_ids:
                user_msg["images"] = [
                    b64
                    for im in row_images[row.id]
                    for b64 in [await asyncio.to_thread(to_base64, im.path)]
                ]
            messages.append(user_msg)
            messages.append({"role": "assistant", "content": a})
            tail_debug.append({
                "question": q,
                "answer": a,
                "persona": tail_names.get(row.persona_id),
            })

    vec_ids = (
        await asyncio.to_thread(search_exchange, query_vec, chat.id, 15)
        if query_vec is not None
        else []
    )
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
        hit_names = await persona_names_for(hits)
        block = "\n".join(
            format_qa(
                r.question[:MAX_HIT_CHARS],
                r.answer[:MAX_HIT_CHARS],
                hit_names.get(r.persona_id),
            )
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
                "persona": hit_names.get(r.persona_id),
            })

    last_msg: dict = {"role": "user", "content": query}
    if images:
        last_msg["images"] = images
    messages.append(last_msg)
    debug = {
        "system_prompt": SYSTEM_PROMPT
        + (
            f"\n\n[persona prompt]\n{persona_prompt}"
            if persona_prompt
            else ""
        ),
        "summaries": summaries_debug,
        "orientation_match": is_orientation,
        "threshold": SUMMARY_SIM_THRESHOLD,
        "raw_tail": tail_debug,
        "rag": rag_debug,
        "question": query,
    }
    return messages, debug


async def maybe_generate_title(chat: Chat, query: str, answer: str) -> None:
    """One-shot LLM title after the first exchange — runs in the background,
    costs a few seconds of compute once per chat, never touches the
    conversation context. Only applies when the title is still the raw
    truncated query, so manual renames are never clobbered."""
    if chat.title != query[:50]:
        return  # already renamed or re-titled
    snippet = f"{query[:400]}\n---\n{answer[:400]}"
    try:
        title, _ = await llm_response(
            [
                {
                    "role": "system",
                    "content": (
                        "Write a short conversation title — 3 to 6 words, "
                        "plain text, no quotes, no trailing punctuation. "
                        "Capture the topic, not the greeting."
                    ),
                },
                {"role": "user", "content": snippet},
            ],
            model=await default_model_name(),
        )
        title = title.strip().strip('"\'*').strip()[:60]
        if title:
            chat.title = title
            await chat.save()
    except Exception:
        pass  # cosmetic feature — never fail a chat over a title


async def save_exchange(
    chat: Chat,
    query: str,
    answer: str,
    used: int,
    image_parts: list[tuple[str, str]] | None = None,
    persona: Persona | None = None,
):
    ctx = await Context.create(
        chat=chat,
        question=query,
        answer=answer,
        persona=persona,
        tokens=used,
        created_by="user",
        updated_by="user",
    )
    if image_parts:
        stem = f"{chat.title or 'chat'}-{ctx.id}"
        await Image.bulk_create(
            [
                Image(
                    context=ctx,
                    mime=mime,
                    path=save_named_upload(b64, mime, f"{stem}-{i}"),
                    created_by="user",
                    updated_by="user",
                )
                for i, (mime, b64) in enumerate(image_parts)
            ]
        )
    chat.tokens = (chat.tokens or 0) + used
    await chat.save()
    if not INDEX_SKIP_RE.search(query):
        # indexing is best-effort — the exchange itself is already saved
        try:
            await asyncio.to_thread(
                store_exchange, ctx.id, chat.id, query, answer
            )
        except Exception:
            pass


async def resolve_request(
    body: ChatRequest, model: str
) -> tuple[LLMModel | None, list[tuple[str, str]] | None, list[str] | None]:
    """Resolve the LLM model row + vision-gated images for a request."""
    llm_model = await LLMModel.get_or_none(name=model)
    caps = (llm_model.capabilities or []) if llm_model else []
    image_parts = None
    if body.images and (not llm_model or "vision" in caps):
        image_parts = [decode_image(s) for s in body.images]
        if any(p is None for p in image_parts):
            raise HTTPException(
                400, "images must be png/jpg/gif/webp under 1 MB each"
            )
    images = [b64 for _, b64 in image_parts] if image_parts else None
    return llm_model, image_parts, images


@router.post("/chat", response_model=ChatResponse)
async def chat(body: ChatRequest, background_tasks: BackgroundTasks):
    """Send a message. Omit chat_id to start a new conversation."""
    chat = await resolve_chat(body.chat_id, body.query)
    persona = await route_persona(chat, body.persona_id)
    model = (
        persona.model or body.model or await default_model_name()
    )
    _, image_parts, images = await resolve_request(body, model)
    messages, _ = await build_messages(
        chat, body.query, persona_prompt(persona), images
    )

    answer, used = await llm_response(messages, model=model, think=body.think)
    first = not await Context.exists(chat=chat)
    await save_exchange(
        chat, body.query, answer, used, image_parts, persona=persona
    )
    if first and (await get_setting("auto_title")) == "true":
        background_tasks.add_task(maybe_generate_title, chat, body.query, answer)
    background_tasks.add_task(maybe_compress, chat, SEGMENT_SIZE, KEEP_RAW)

    return {
        "chat_id": str(chat.uuid),
        "answer": answer,
        "persona": persona.name,
        "persona_avatar": persona_avatar_url(persona),
    }


@router.post("/chat/stream")
async def chat_stream(body: ChatRequest, background_tasks: BackgroundTasks):
    """Same as /chat but streams answer tokens via SSE."""
    chat = await resolve_chat(body.chat_id, body.query)
    persona = await route_persona(chat, body.persona_id)
    model = (
        persona.model or body.model or await default_model_name()
    )
    _, image_parts, images = await resolve_request(body, model)
    messages, debug = await build_messages(
        chat, body.query, persona_prompt(persona), images
    )

    async def events():
        yield f"data: {json.dumps({'persona': persona.name, 'persona_avatar': persona_avatar_url(persona)})}\n\n"
        if body.debug:
            yield f"data: {json.dumps({'debug': debug})}\n\n"
        parts = []
        usage = 0
        prompt_tokens = 0
        completion_tokens = 0
        async for ev in llm_stream(messages, model=model, think=body.think):
            if "token" in ev:
                parts.append(ev["token"])
                yield f"data: {json.dumps({'token': ev['token']})}\n\n"
            elif "thinking" in ev:
                yield f"data: {json.dumps({'thinking': ev['thinking']})}\n\n"
            else:
                usage = ev["usage"]
                prompt_tokens = ev["prompt_tokens"]
                completion_tokens = ev["completion_tokens"]

        answer = "".join(parts)
        first = not await Context.exists(chat=chat)
        await save_exchange(
            chat, body.query, answer, usage, image_parts, persona=persona
        )
        if first and (await get_setting("auto_title")) == "true":
            background_tasks.add_task(
                maybe_generate_title, chat, body.query, answer
            )
        background_tasks.add_task(maybe_compress, chat, SEGMENT_SIZE, KEEP_RAW)
        if body.debug:
            yield f"data: {json.dumps({'debug_usage': {'prompt': prompt_tokens, 'completion': completion_tokens, 'total': usage}})}\n\n"
        yield f"data: {json.dumps({'chat_id': str(chat.uuid), 'persona': persona.name, 'persona_avatar': persona_avatar_url(persona), 'done': True})}\n\n"

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/images/{image_id}")
async def get_image(image_id: int):
    """Serve a stored upload. Path is a random uuid — unguessable."""
    img = await Image.get_or_none(id=image_id)
    path = UPLOAD_DIR / img.path if img else None
    if not img or not path or not path.is_file():
        raise HTTPException(404, "image not found")
    return FileResponse(path, media_type=img.mime)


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
async def get_chat(
    chat_uuid: uuid.UUID,
    before_id: int | None = None,
    limit: int = 100,
):
    """Get a conversation's message history, newest-last. Paginate upwards
    with `before_id` (exclusive): pass the oldest exchange id you have."""
    chat = await Chat.get_or_none(uuid=chat_uuid)
    if not chat:
        raise HTTPException(404, "chat not found")
    qs = Context.filter(chat=chat)
    if before_id is not None:
        qs = qs.filter(id__lt=before_id)
    rows = (
        await qs.order_by("-id").limit(limit + 1).prefetch_related("images")
    )
    has_more = len(rows) > limit
    rows = list(reversed(rows[:limit]))
    segments = await Segment.filter(chat=chat).order_by("start_id")
    if not chat.persona_id:
        # legacy chat predating personas — adopt the default
        await ensure_personas()
        chat.persona = await default_persona()
        await chat.save()
    await chat.fetch_related("persona")
    pos = {row.id: idx for idx, row in enumerate(rows)}
    hist_personas = {
        p.id: p
        for p in await Persona.filter(
            id__in={r.persona_id for r in rows if r.persona_id}
        )
    }
    persona_names = {pid: p.name for pid, p in hist_personas.items()}
    persona_avatars = {
        pid: persona_avatar_url(p) for pid, p in hist_personas.items()
    }
    messages = []
    for row in rows:
        user_msg = {"role": "user", "content": row.question, "id": row.id}
        if row.images:
            user_msg["images"] = [f"/images/{im.id}" for im in row.images]
        messages.append(user_msg)
        messages.append(
            {
                "role": "assistant",
                "content": row.answer,
                "persona_name": persona_names.get(row.persona_id),
                "persona_avatar_url": persona_avatars.get(row.persona_id),
            }
        )
    return {
        "chat_id": str(chat.uuid),
        "title": chat.title,
        "tokens": chat.tokens,
        "message_count": len(rows),
        "updated_at": chat.updated_at.isoformat(),
        "messages": messages,
        "has_more": has_more,
        "persona": (
            {
                "id": chat.persona.id,
                "name": chat.persona.name,
                "is_builtin": chat.persona.is_builtin,
                "avatar_url": persona_avatar_url(chat.persona),
                "model": chat.persona.model,
            }
            if chat.persona
            else None
        ),
        "segments": [
            {
                "start_id": s.start_id,
                "end_id": s.end_id,
                "start_idx": pos.get(s.start_id, 0),
                "end_idx": pos.get(s.end_id, pos.get(s.start_id, 0)),
                "start_time": (
                    rows[pos[s.start_id]].created_at.isoformat()
                    if s.start_id in pos
                    else s.created_at.isoformat()
                ),
                "summary": s.summary,
                "created_at": s.created_at.isoformat(),
            }
            for s in segments
        ],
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
    for path in await Image.filter(
        context_id__in=context_ids
    ).values_list("path", flat=True):
        delete_upload(path)
    await Image.filter(context_id__in=context_ids).delete()
    await Context.filter(chat=chat).delete()
    await chat.delete()
    return {"chat_id": str(chat_uuid), "deleted": True}
