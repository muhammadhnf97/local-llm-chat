import re

from core.llm import llm_response
from models.context import Chat, Context

MAX_SUMMARY_CHARS = 2000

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


async def maybe_compress(chat: Chat, COMPRESS_EVERY: int = 10, KEEP_RAW: int = 3):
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
        f"Q: {_strip_code(r.question)}\nA: {_strip_code(r.answer)}"
        for r in to_compress
    )
    summary, used = await llm_response([
        {
            "role": "system",
            "content": (
                "Summarize this conversation in ONE plain paragraph, "
                "under 100 words. Just the key points — no markdown, "
                "no lists, no code, no questions. Capture user goals, "
                "decisions, names, and topics discussed. Describe what "
                "was talked about, not the content itself."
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

    chat.summary = _strip_md(summary.strip())[:MAX_SUMMARY_CHARS]
    chat.last_summarized_context_id = to_compress[-1].id
    chat.tokens = (chat.tokens or 0) + used
    await chat.save()
