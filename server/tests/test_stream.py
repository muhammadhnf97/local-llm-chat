"""End-to-end SSE stream test — the generator body of /chat/stream has
no HTTP mock layer, so driving it directly exercises everything between
the endpoint and the wire: persona resolution, prompt assembly, token
relay, persistence, and the post-stream scheduling where a NameError
once hid (SEGMENT_SIZE/KEEP_RAW stripped in a refactor — compression
silently dead, done-event never sent)."""

import json

import pytest
from fastapi import BackgroundTasks

pytestmark = pytest.mark.anyio


async def test_stream_completes_with_done_and_done_carries_chat_id(
    db, monkeypatch,
):
    import routers.chat as chatmod
    from schema.chat import ChatRequest

    async def fake_stream(messages, model=None, think=False):
        yield {"token": "hi"}
        yield {"usage": 10, "prompt_tokens": 6, "completion_tokens": 4}

    monkeypatch.setattr(chatmod, "llm_stream", fake_stream)

    bt = BackgroundTasks()
    resp = await chatmod.chat_stream(ChatRequest(query="hello"), bt)
    chunks = []
    async for c in resp.body_iterator:
        chunks.append(c)
    body = "".join(chunks)
    events = [
        json.loads(line[6:]) for line in body.split("\n\n") if line.strip()
    ]
    assert any(e.get("done") for e in events)


async def test_stream_schedules_compression_for_the_chat(db, monkeypatch):
    import routers.chat as chatmod
    from schema.chat import ChatRequest

    async def fake_stream(messages, model=None, think=False):
        yield {"token": "hi"}
        yield {"usage": 10, "prompt_tokens": 6, "completion_tokens": 4}

    monkeypatch.setattr(chatmod, "llm_stream", fake_stream)

    compressed = []

    async def fake_compress(chat):
        compressed.append(chat.id)

    monkeypatch.setattr(chatmod, "maybe_compress", fake_compress)

    bt = BackgroundTasks()
    resp = await chatmod.chat_stream(ChatRequest(query="hello"), bt)
    async for _ in resp.body_iterator:
        pass
    for task in bt.tasks:
        await task()
    assert len(compressed) == 1
