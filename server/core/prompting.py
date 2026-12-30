"""Prompt assembly: which memory sections reach the model, and why.

This is the read-path of the memory system — compression (write-path)
lives in core.utils. Everything here is pure assembly: no HTTP, no
transport. The debug dict mirrors the injection decisions exactly so
the UI can show the user precisely what the model was told."""

import asyncio
import re

from core.embed import try_embed
from core.images import to_base64
from core.search import search_keywords
from core.rag import search_exchange
from core.utils import (
    ORIENTATION_RE,
    cosine_sim,
    format_qa,
    persona_names_for,
)
from models.context import Chat, Context
from models.image import Image
from models.segment import Segment
from models.webpage import WebPage

SYSTEM_PROMPT = (
    "Reply in English. If you are not sure about a fact, say so instead of guessing. "
    "Use earlier context only when it is relevant to my current message, and "
    "never force old topics into unrelated questions. If I move on, follow my lead. "
    "When I ask about our earlier conversation, answer only from the history "
    "provided and say plainly if it is insufficient. "
    "If the answer already exists in the provided context, find another answer as additional of previous answer "
    "For general questions, answer normally from your own knowledge. "
    "When my message includes a link, the page content is fetched and provided "
    "to you — never claim you cannot open links. If the content is missing, "
    "say the page could not be fetched."
)
SUMMARY_SIM_THRESHOLD = 0.5  # min cosine sim to inject chat summary
MAX_EXCHANGE_CHARS = 1200    # cap Q+A text injected per raw-tail exchange
MAX_HIT_CHARS = 800          # cap Q+A text injected per RAG hit
IMAGE_REF_RE = re.compile(
    r"\b(image|images|photo|photos|picture|pictures|pic|pics|"
    r"screenshot|screenshots|gambar|foto)\b",
    re.IGNORECASE,
)
IMAGE_REINJECT_LIMIT = 4     # max recent exchanges whose images get re-sent
CARRYOVER_WINDOW = 4         # exchanges a fetched page rides free after being linked
CARRYOVER_SIM = 0.40         # min cosine sim for older pages — measured: topical
                             # follow-ups score 0.42-0.50, topic drift 0.31-0.34
CARRYOVER_MAX_PAGES = 2      # cap re-injected pages per message — budget discipline
CARRYOVER_SCAN = 30          # how far back stored pages are even considered
MAX_DIGEST_LINKS = 15        # nav digest rows injected per page — full urls, copyable


def link_digest(links: list | None) -> str:
    """Compact rendering of a page's nav map for injection. Full URLs
    deliberately — small models copy accurately but construct poorly.
    This block is what makes navigation questions answerable: the model
    cannot fetch a page it does not know exists."""
    if not links:
        return ""
    rows = "\n".join(
        f"- {l['url']} — {l['text']}" for l in links[:MAX_DIGEST_LINKS]
    )
    return f"\n[pages linked from this site]\n{rows}"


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


async def build_messages(
    chat: Chat,
    query: str,
    persona_prompt: str | None = None,
    images: list[str] | None = None,
    web_pages: list | None = None,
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

    web_debug = []
    if web_pages:
        blocks = []
        for pg in web_pages:
            if pg.text:
                blocks.append(
                    f"[source: {pg.url}"
                    + (f" — {pg.title}" if pg.title else "")
                    + f"]\n{pg.text}"
                    + link_digest(getattr(pg, "links", None))
                )
                web_debug.append({
                    "url": pg.url, "title": pg.title,
                    "chars": len(pg.text), "fetched": True,
                })
            else:
                blocks.append(
                    f"[source: {pg.url} — COULD NOT BE FETCHED: {pg.error}]\n"
                    "The user linked this page but its content is unavailable. "
                    "Say plainly that you could not read it — do not guess."
                )
                web_debug.append({
                    "url": pg.url, "title": None,
                    "chars": 0, "fetched": False, "error": pg.error,
                })
        messages.append({
            "role": "system",
            "content": "Web content the user provided by link — "
            "answer from it when relevant, and cite the source:\n\n"
            + "\n\n".join(blocks),
        })

    # --- carryover: re-inject pages fetched earlier in this chat ---
    # Mirrors the memory system's dual structure: pages inside the follow-up
    # window ride free (terse follow-ups like "and the second point?" carry
    # no semantic signal), older pages must earn relevance through the same
    # embedding gate as everything else. Never re-fetched — the stored text
    # is exactly what the model saw, and re-pasting the link is the refresh.
    fresh_urls = {pg.url for pg in web_pages or []}
    stored = await WebPage.filter(context__chat=chat).order_by("-id").limit(
        CARRYOVER_SCAN
    )
    if stored:
        recent_ids = set(
            await Context.filter(chat=chat)
            .order_by("-id")
            .limit(CARRYOVER_WINDOW)
            .values_list("id", flat=True)
        )
        seen_urls = set(fresh_urls)
        picked = []
        for row in stored:  # newest first — priority order for the cap
            if len(picked) >= CARRYOVER_MAX_PAGES:
                break
            if row.url in seen_urls:
                continue
            seen_urls.add(row.url)
            sim = (
                cosine_sim(query_vec, row.embedding)
                if query_vec is not None and row.embedding
                else 0.0
            )
            if row.context_id in recent_ids:
                reason = "follow-up window"
            elif sim >= CARRYOVER_SIM:
                reason = "similarity"
            else:
                continue
            picked.append((row, reason, sim))
        if picked:
            blocks = []
            for row, reason, sim in picked:
                blocks.append(
                    f"[source: {row.url}"
                    + (f" — {row.title}" if row.title else "")
                    + f"]\n{row.text}"
                    + link_digest(row.links)
                )
                web_debug.append({
                    "url": row.url, "title": row.title,
                    "chars": len(row.text), "fetched": True,
                    "carryover": True, "reason": reason,
                    "similarity": round(sim, 3),
                })
            messages.append({
                "role": "system",
                "content": "Earlier in this conversation the user shared "
                "these pages — content as fetched at the time. Answer from "
                "it when relevant, and cite the source:\n\n"
                + "\n\n".join(blocks),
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
        "web": web_debug,
        "question": query,
    }
    return messages, debug
