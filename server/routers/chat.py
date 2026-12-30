import asyncio
import json
import re
import uuid

from fastapi import APIRouter, BackgroundTasks, HTTPException
from fastapi.responses import FileResponse, StreamingResponse

from core.images import (
    UPLOAD_DIR,
    decode_image,
    delete_upload,
    save_named_upload,
)
from core.llm import llm_response, llm_stream
from core.prompting import build_messages, link_digest
from core.rag import store_exchange, delete_exchanges
from routers.models import default_model_name
from core.utils import INDEX_SKIP_RE, maybe_compress
from core.webfetch import find_urls, fetch_page
from core.embed import try_embed
from models.context import Chat, Context
from models.setting import get_setting
from models.image import Image
from models.llm import LLMModel
from models.persona import Persona
from models.segment import Segment
from models.webimage import WebImage
from models.webpage import WebPage
from core.personas import (
    avatar_url as persona_avatar_url,
    default_persona,
    ensure_personas,
    persona_prompt,
)
from schema.chat import (
    ChatDeleteResponse,
    ChatDetail,
    ChatRequest,
    ChatSummary,
    ChatUpdate,
)

router = APIRouter(tags=["chat"])

MAX_TOOL_ITERATIONS = 3   # observe-decide-act cycles per message — bounded by construction
MAX_TOOL_PAGES = 4        # total pages the model may pull per message
MAX_CALLS_PER_ITER = 2    # parallel fetches honored per iteration
FETCH_PAGE_TOOL = {
    "type": "function",
    "function": {
        "name": "fetch_page",
        "description": (
            "Fetch a web page and read its text content. Use this when the user "
            "asks about a page or section of a site you do not have content for "
            "yet — linked pages are listed after each page's text."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "url": {
                    "type": "string",
                    "description": "Absolute http(s) URL to fetch",
                }
            },
            "required": ["url"],
        },
    },
}
TOOL_INSTRUCTION = (
    "You have a fetch_page tool. When the user asks about a specific page or "
    "section of a site (careers, about, pricing…) and its content is not already "
    "provided, fetch it with the tool instead of saying you cannot access it. "
    "Linked pages are listed after each page's text. Do not fetch speculatively "
    "— answer directly from content you already have when it is sufficient."
)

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
    web_images: list[dict] | None = None,
    web_pages: list | None = None,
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
    if web_images:
        await WebImage.bulk_create(
            [WebImage(context=ctx, url=i["url"], alt=i["alt"]) for i in web_images]
        )
    if web_pages:
        await WebPage.bulk_create(
            [
                WebPage(
                    context=ctx,
                    url=pg.url,
                    title=pg.title,
                    text=pg.text,
                    embedding=pg.embedding,
                    links=pg.links or None,
                )
                for pg in web_pages
                if pg.text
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


@router.post("/chat/stream")
async def chat_stream(body: ChatRequest, background_tasks: BackgroundTasks):
    """Same as /chat but streams answer tokens via SSE."""
    chat = await resolve_chat(body.chat_id, body.query)
    persona = await route_persona(chat, body.persona_id)
    model = (
        persona.model or body.model or await default_model_name()
    )
    _, image_parts, images = await resolve_request(body, model)
    web_pages = (
        await asyncio.gather(*(fetch_page(u) for u in find_urls(body.query)))
    ) or None
    if web_pages:
        # embedding input matches the measured carryover gate: title + lead text
        vecs = await asyncio.gather(
            *(
                asyncio.to_thread(
                    try_embed, (pg.title or "") + "\n" + (pg.text or "")[:600]
                )
                for pg in web_pages
                if pg.text
            )
        )
        for pg, vec in zip((p for p in web_pages if p.text), vecs):
            pg.embedding = vec
    messages, debug = await build_messages(
        chat, body.query, persona_prompt(persona), images, web_pages
    )
    # the tool loop engages only when web content is in play — a fresh paste
    # now, or stored pages from earlier (carryover candidates). Pure local
    # conversation never pays for or risks tool behavior.
    has_web_history = await WebPage.filter(context__chat=chat).exists()
    tools_active = bool(web_pages) or has_web_history
    if tools_active:
        messages.insert(-1, {"role": "system", "content": TOOL_INSTRUCTION})

    async def events():
        yield f"data: {json.dumps({'persona': persona.name, 'persona_avatar': persona_avatar_url(persona)})}\n\n"
        if body.debug:
            yield f"data: {json.dumps({'debug': debug})}\n\n"
        parts = []
        usage = 0
        prompt_tokens = 0
        completion_tokens = 0
        iterations = 0
        fetched_urls = {pg.url for pg in web_pages or []}
        tool_pages: list = []

        # the bounded observe-decide-act loop: each pass streams normally;
        # tool calls execute server-side and feed back as tool messages.
        # after MAX_TOOL_ITERATIONS the final pass runs tool-less, which
        # forces a plain answer — the loop cannot run away by construction.
        while True:
            use_tools = (
                [FETCH_PAGE_TOOL]
                if tools_active and iterations < MAX_TOOL_ITERATIONS
                else None
            )
            pending = []
            async for ev in llm_stream(messages, model=model, think=body.think, tools=use_tools):
                if "token" in ev:
                    parts.append(ev["token"])
                    yield f"data: {json.dumps({'token': ev['token']})}\n\n"
                elif "thinking" in ev:
                    yield f"data: {json.dumps({'thinking': ev['thinking']})}\n\n"
                elif "tool_call" in ev:
                    pending.append(ev["tool_call"])
                else:
                    usage += ev["usage"]
                    prompt_tokens += ev["prompt_tokens"]
                    completion_tokens += ev["completion_tokens"]
            if not pending:
                break
            calls = [
                {"function": {"name": tc.function.name, "arguments": tc.function.arguments}}
                for tc in pending[:MAX_CALLS_PER_ITER]
            ]
            messages.append({"role": "assistant", "content": "", "tool_calls": calls})
            for call in calls:
                url = (call["function"]["arguments"] or {}).get("url") or ""
                if not url.startswith("http"):
                    result = "error: fetch_page needs an absolute http(s) url"
                elif url in fetched_urls:
                    result = "this page was already fetched — answer from the content you have"
                elif len(tool_pages) >= MAX_TOOL_PAGES:
                    result = "page budget for this message exhausted — answer from what you have"
                else:
                    yield f"data: {json.dumps({'tool_fetch': {'url': url}})}\n\n"
                    page = await fetch_page(url)
                    fetched_urls.add(url)
                    if page.text:
                        tool_pages.append(page)
                        result = (
                            f"[source: {page.url}"
                            + (f" — {page.title}" if page.title else "")
                            + f"]\n{page.text}"
                            + link_digest(page.links)
                        )
                    else:
                        result = f"could not fetch {url}: {page.error} — report this plainly rather than guessing."
                messages.append({"role": "tool", "name": "fetch_page", "content": result})
            iterations += 1

        # tool-fetched pages join the evidence record exactly like pasted
        # ones — embedded for the carryover gate, stored with the exchange
        if tool_pages:
            vecs = await asyncio.gather(
                *(asyncio.to_thread(try_embed, (pg.title or "") + "\n" + pg.text[:600]) for pg in tool_pages)
            )
            for pg, vec in zip(tool_pages, vecs):
                pg.embedding = vec

        answer = "".join(parts)
        first = not await Context.exists(chat=chat)
        all_pages = (web_pages or []) + tool_pages
        all_web_images = [
            img for pg in all_pages for img in pg.images
        ]
        await save_exchange(
            chat, body.query, answer, usage, image_parts, persona=persona,
            web_images=all_web_images or None,
            web_pages=all_pages or None,
        )
        if all_web_images:
            yield f"data: {json.dumps({'web_images': all_web_images})}\n\n"
        if first and (await get_setting("auto_title")) == "true":
            background_tasks.add_task(
                maybe_generate_title, chat, body.query, answer
            )
        background_tasks.add_task(maybe_compress, chat)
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
        await qs.order_by("-id").limit(limit + 1)
        .prefetch_related("images", "web_images")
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
        assistant_msg = {
            "role": "assistant",
            "content": row.answer,
            "persona_name": persona_names.get(row.persona_id),
            "persona_avatar_url": persona_avatars.get(row.persona_id),
        }
        if row.web_images:
            assistant_msg["web_images"] = [
                {"url": wi.url, "alt": wi.alt} for wi in row.web_images
            ]
        messages.append(assistant_msg)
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
    await WebImage.filter(context_id__in=context_ids).delete()
    await Context.filter(chat=chat).delete()
    await chat.delete()
    return {"chat_id": str(chat_uuid), "deleted": True}
