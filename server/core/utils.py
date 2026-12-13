from core.llm import llm_response
from models.context import Chat, Context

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
        f"Q: {r.question}\nA: {r.answer}" for r in to_compress
    )
    summary, used = await llm_response([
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
    chat.tokens = (chat.tokens or 0) + used
    await chat.save()