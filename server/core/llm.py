from collections.abc import AsyncIterator

from ollama import AsyncClient

MODEL = "qwen3.5:4b-mlx"


def _think_kwargs(think: bool) -> dict:
    # thinking models default to ON in Ollama — must pass false explicitly
    return {"think": think}


async def llm_response(
    messages: list[dict],
    model: str = MODEL,
    think: bool = False,
) -> tuple[str, int]:
    client = AsyncClient()
    response = await client.chat(
        model=model, messages=messages, **_think_kwargs(think)
    )
    usage = (
        getattr(response, "prompt_eval_count", 0) or 0
    ) + (getattr(response, "eval_count", 0) or 0)
    return response["message"]["content"], usage


async def llm_stream(
    messages: list[dict],
    model: str = MODEL,
    think: bool = False,
    tools: list | None = None,
) -> AsyncIterator[dict]:
    """Yields {"token"} / {"thinking"} / {"tool_call"} chunks, then {"usage"}.
    Tool calls arrive as whole objects per chunk in streaming mode (measured):
    each yielded entry is one complete call — no reassembly needed."""
    client = AsyncClient()
    kwargs = {"model": model, "messages": messages, "stream": True, **_think_kwargs(think)}
    if tools:
        kwargs["tools"] = tools
    async for chunk in await client.chat(**kwargs):
        if chunk.get("done"):
            yield {
                "usage": (chunk.get("prompt_eval_count") or 0)
                + (chunk.get("eval_count") or 0),
                "prompt_tokens": chunk.get("prompt_eval_count") or 0,
                "completion_tokens": chunk.get("eval_count") or 0,
            }
            continue
        msg = chunk["message"]
        thinking = msg.get("thinking")
        if thinking:
            yield {"thinking": thinking}
        content = msg.get("content")
        if content:
            yield {"token": content}
        for tc in msg.get("tool_calls") or []:
            yield {"tool_call": tc}
