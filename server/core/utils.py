import re

from core.llm import llm_response
from models.context import Chat, Context

MAX_SUMMARY_CHARS = 2000

_CODE_FENCE = re.compile(r"```.*?```", re.DOTALL)


def _strip_code(text: str) -> str:
    return _CODE_FENCE.sub("[code]", text)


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
                "Compress conversation history into a brief summary. "
                "Under 150 words, plain prose or short bullets. "
                "Capture only: user goals, key facts, decisions, names, "
                "open questions, and topics discussed. "
                "Do NOT include code, code blocks, verbatim quotes, or "
                "full answers — describe what was discussed, not the "
                "content itself."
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

    chat.summary = summary[:MAX_SUMMARY_CHARS]
    chat.last_summarized_context_id = to_compress[-1].id
    chat.tokens = (chat.tokens or 0) + used
    await chat.save()
