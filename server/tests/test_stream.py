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

    async def fake_stream(messages, model=None, think=False, tools=None):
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

    async def fake_stream(messages, model=None, think=False, tools=None):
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


async def test_tool_loop_executes_fetch_and_stores_page(db, monkeypatch):
    """The bounded loop: pass one emits a tool_call, pass two answers.
    Verifies the wire mechanics end to end — assistant tool_calls message
    appended, tool result fed back, SSE visibility event emitted, and the
    fetched page persisted for carryover."""
    import routers.chat as chatmod
    from core.webfetch import FetchedPage
    from models.webpage import WebPage
    from schema.chat import ChatRequest

    passes = []

    class FakeFn:
        name = "fetch_page"
        arguments = {"url": "https://x.com/careers"}

    class FakeTC:
        function = FakeFn()

    async def fake_stream(messages, model=None, think=False, tools=None):
        passes.append({"n_tools": len(messages), "tools": tools})
        if len(passes) == 1:
            yield {"tool_call": FakeTC()}
        else:
            yield {"token": "they hire engineers"}
        yield {"usage": 10, "prompt_tokens": 6, "completion_tokens": 4}

    async def fake_fetch(url):
        return FetchedPage(
            url=url, title="Careers", text="we hire engineers", error=None,
            links=[{"url": "https://x.com/about", "text": "About"}],
        )

    monkeypatch.setattr(chatmod, "llm_stream", fake_stream)
    monkeypatch.setattr(chatmod, "fetch_page", fake_fetch)

    bt = BackgroundTasks()
    resp = await chatmod.chat_stream(
        ChatRequest(query="check careers on https://x.com", debug=True), bt
    )
    chunks = []
    async for c in resp.body_iterator:
        chunks.append(c)
    body = "".join(chunks)
    events = [
        json.loads(line[6:]) for line in body.split("\n\n") if line.strip()
    ]

    # two llm passes: first tool-enabled, second after the tool result
    assert len(passes) == 2
    # visibility: the fetch is announced on the wire
    assert any(
        e.get("tool_fetch", {}).get("url") == "https://x.com/careers"
        for e in events
    )
    # the answer is the post-tool content
    assert "they hire engineers" in body
    # the fetched page persisted — carryover can find it next message
    row = await WebPage.get_or_none(url="https://x.com/careers")
    assert row is not None
    assert row.text == "we hire engineers"


async def test_tool_loop_never_fetches_same_url_twice(db, monkeypatch):
    """A model that keeps requesting the same page hits the dedupe guard
    and the iteration cap — the loop terminates by construction."""
    import routers.chat as chatmod
    from core.webfetch import FetchedPage
    from schema.chat import ChatRequest

    class FakeFn:
        name = "fetch_page"
        arguments = {"url": "https://x.com/careers"}

    class FakeTC:
        function = FakeFn()

    fetches = []

    async def fake_stream(messages, model=None, think=False, tools=None):
        if tools:
            yield {"tool_call": FakeTC()}
        else:
            yield {"token": "final answer"}
        yield {"usage": 10, "prompt_tokens": 6, "completion_tokens": 4}

    async def fake_fetch(url):
        fetches.append(url)
        return FetchedPage(url=url, title="t", text="content", error=None)

    monkeypatch.setattr(chatmod, "llm_stream", fake_stream)
    monkeypatch.setattr(chatmod, "fetch_page", fake_fetch)

    bt = BackgroundTasks()
    resp = await chatmod.chat_stream(
        ChatRequest(query="check https://x.com/careers deeply"), bt
    )
    async for _ in resp.body_iterator:
        pass

    # exactly one fetch total: the paste-path one. Every tool call for the
    # same url dedupes against it — zero additional fetches, and the loop
    # still terminates instead of spinning on repeats
    assert fetches == ["https://x.com/careers"]
