from collections.abc import AsyncIterator

from ollama import AsyncClient

MODEL = "qwen2.5:7b"


async def llm_response(messages: list[dict]) -> tuple[str, int]:
    client = AsyncClient()
    response = await client.chat(model=MODEL, messages=messages)
    usage = (
        getattr(response, "prompt_eval_count", 0) or 0
    ) + (getattr(response, "eval_count", 0) or 0)
    return response["message"]["content"], usage


async def llm_stream(messages: list[dict]) -> AsyncIterator[dict]:
    """Yields {"token": str} chunks, then a final {"usage": int}."""
    client = AsyncClient()
    async for chunk in await client.chat(
        model=MODEL, messages=messages, stream=True
    ):
        if chunk.get("done"):
            yield {
                "usage": (chunk.get("prompt_eval_count") or 0)
                + (chunk.get("eval_count") or 0),
                "prompt_tokens": chunk.get("prompt_eval_count") or 0,
                "completion_tokens": chunk.get("eval_count") or 0,
            }
            continue
        content = chunk["message"]["content"]
        if content:
            yield {"token": content}
