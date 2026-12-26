import asyncio
import re

from core.embed import try_embed
from core.llm import MODEL, llm_response
from models.context import Chat, Context
from models.persona import Persona
from models.llm import default_model
from models.segment import Segment

MAX_SUMMARY_CHARS = 2000

# semantic boundary detection: consecutive-question cosine sim below
# this marks a topic shift; groups smaller than MIN_SEG_ROWS get merged
SHIFT_THRESHOLD = 0.4
MIN_SEG_ROWS = 2

# orientation/meta questions — never indexed for retrieval
ORIENTATION_RE = re.compile(
    r"\b(remember|recap|earlier|before|history|we (talked|discussed)|"
    r"topics?|what did we|our (chat|conversation))\b",
    re.IGNORECASE,
)

# narrower pattern for excluding exchanges from the retrieval index —
# meta-questions about the conversation itself carry no topic content
INDEX_SKIP_RE = re.compile(
    r"\b(remember|recap|what did we|do you (remember|recall)|"
    r"our (chat|conversation|topics?|history)|"
    r"conversation (so far|history)|"
    r"earlier (topics?|messages|conversation)|"
    r"topics? (we|i|you) (talked|discussed|covered)|"
    r"your (memory|history))\b",
    re.IGNORECASE,
)

_CODE_FENCE = re.compile(r"```.*?```", re.DOTALL)
_MD = re.compile(r"[*_`#]+")


def _strip_code(text: str) -> str:
    return _CODE_FENCE.sub("[code]", text)


def _strip_md(text: str) -> str:
    return _MD.sub("", text)




def format_qa(question: str, answer: str, persona_name: str | None) -> str:
    """One exchange, speaker-labeled: Q(user) / A(persona). Attribution
    keeps personas anchored to their voice and makes foreign speakers
    visible in history."""
    speaker = persona_name or "assistant"
    return f"Q(user): {question}\nA({speaker}): {answer}"


async def persona_names_for(rows: list[Context]) -> dict[int, str]:
    """persona_id -> name for a batch of Context rows."""
    ids = {r.persona_id for r in rows if r.persona_id}
    if not ids:
        return {}
    return {
        p.id: p.name
        for p in await Persona.filter(id__in=ids)
    }

def cosine_sim(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = sum(x * x for x in a) ** 0.5
    nb = sum(x * x for x in b) ** 0.5
    return dot / (na * nb) if na and nb else 0.0


async def _compress_group(chat: Chat, rows: list[Context]) -> int:
    """Summarize one coherent group of rows into a Segment. Returns tokens used."""
    names = await persona_names_for(rows)
    old_text = "\n".join(
        format_qa(
            _strip_code(r.question),
            _strip_code(r.answer),
            names.get(r.persona_id),
        )
        for r in rows
    )
    model = await default_model()
    summary, used = await llm_response(
        [
        {
            "role": "system",
            "content": (
                "Summarize this conversation segment in ONE plain paragraph, "
                "under 100 words. Just the key points — no markdown, "
                "no lists, no code, no questions. Capture user goals, "
                "decisions, names, and topics discussed. Describe what "
                "was talked about, not the content itself."
            ),
        },
        {
            "role": "user",
            "content": f"Exchanges:\n{old_text}\n\nWrite the summary.",
        },
        ],
        model=model.name if model else MODEL,
    )
    await Segment.create(
        chat=chat,
        start_id=rows[0].id,
        end_id=rows[-1].id,
        summary=_strip_md(summary.strip())[:MAX_SUMMARY_CHARS],
    )
    return used


# one compression per chat at a time — background tasks can otherwise
# interleave and compress the same rows twice
_compress_locks: dict[int, asyncio.Lock] = {}


async def _compress_once(chat: Chat, SEGMENT_SIZE: int = 10, KEEP_RAW: int = 4):
    """Compress a full segment of old exchanges into its own summary.

    A segment covers a contiguous run of context rows; the current
    (still-growing) segment stays raw. Summaries are generated from raw
    exchanges only — no chaining, so drift does not accumulate.
    """
    last_seg = (
        await Segment.filter(chat=chat).order_by("-end_id").first()
    )
    legacy_wm = chat.last_summarized_context_id or 0
    watermark = max(legacy_wm, last_seg.end_id if last_seg else 0)

    unsummarized = await Context.filter(
        chat=chat, id__gt=watermark
    ).order_by("id")

    if len(unsummarized) < SEGMENT_SIZE:
        return

    to_compress = unsummarized[:-KEEP_RAW]
    if not to_compress:
        return

    # semantic boundaries: embed each question, split where consecutive
    # similarity drops below SHIFT_THRESHOLD
    qvecs = await asyncio.to_thread(
        lambda: [try_embed(r.question or "") for r in to_compress]
    )
    groups = [[to_compress[0]]]
    for i in range(1, len(to_compress)):
        # None vecs (embedding unavailable) -> no split, one big group
        if (
            qvecs[i - 1] is not None
            and qvecs[i] is not None
            and cosine_sim(qvecs[i - 1], qvecs[i]) < SHIFT_THRESHOLD
        ):
            groups.append([])
        groups[-1].append(to_compress[i])

    # merge groups smaller than MIN_SEG_ROWS into a neighbor
    merged: list[list[Context]] = []
    for g in groups:
        if merged and len(g) < MIN_SEG_ROWS:
            merged[-1].extend(g)
        else:
            merged.append(list(g))
    if len(merged) > 1 and len(merged[-1]) < MIN_SEG_ROWS:
        merged[-2].extend(merged.pop())
    if len(merged) > 1 and len(merged[0]) < MIN_SEG_ROWS:
        merged[1] = merged[0] + merged[1]
        merged.pop(0)

    used = 0
    for g in merged:
        used += await _compress_group(chat, g)

    chat.tokens = (chat.tokens or 0) + used
    await chat.save()


async def maybe_compress(chat: Chat, SEGMENT_SIZE: int = 10, KEEP_RAW: int = 4):
    """Serialize compression per chat — overlapping background tasks would
    otherwise compress the same rows twice."""
    lock = _compress_locks.setdefault(chat.id, asyncio.Lock())
    async with lock:
        await _compress_once(chat, SEGMENT_SIZE, KEEP_RAW)
