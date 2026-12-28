"""End-to-end memory pipeline: compression produces segments, and those
segments actually get injected back into the prompt. The LLM and the
embedder are mocked — this tests the plumbing, not the prose."""

import pytest

pytestmark = pytest.mark.anyio


async def _mk(name, **kw):
    from models.persona import Persona

    return await Persona.create(
        name=name, prompt="p", created_by="t", updated_by="t", **kw
    )


async def test_compression_then_injection(db, monkeypatch):
    import core.utils as utils
    from models.context import Chat, Context
    from models.segment import Segment
    from routers.chat import build_messages

    # canned summarizer + uniform embeddings (cosine sim 1.0 everywhere,
    # so no topic-shift splits — one clean segment)
    async def fake_llm(messages, model=None, think=False):
        return "User discussed hiking boots and trail plans.", 42

    monkeypatch.setattr(utils, "llm_response", fake_llm)
    monkeypatch.setattr(
        utils, "try_embed", lambda text: [1.0, 0.0, 0.0]
    )

    persona = await _mk("memtest", is_builtin=True)
    chat = await Chat.create(
        title="t", created_by="t", updated_by="t", persona=persona
    )
    rows = []
    for i in range(14):
        rows.append(
            await Context.create(
                chat=chat,
                question=f"question {i}",
                answer=f"answer {i}",
                persona=persona,
                created_by="t",
                updated_by="t",
            )
        )

    await utils.maybe_compress(chat, SEGMENT_SIZE=10, KEEP_RAW=4)

    segments = await Segment.filter(chat=chat).order_by("start_id")
    assert len(segments) == 1
    seg = segments[0]
    # 14 rows, last 4 stay raw → rows 0..9 compressed
    assert seg.start_id == rows[0].id
    assert seg.end_id == rows[9].id
    assert seg.summary == "User discussed hiking boots and trail plans."
    await chat.refresh_from_db()
    assert chat.tokens == 42

    # injection: an orientation question must surface the summary
    messages, debug = await build_messages(
        chat, "what did we talk about?", persona_prompt=None
    )
    system_text = "\n".join(
        m["content"] for m in messages if m["role"] == "system"
    )
    assert "hiking boots" in system_text
    assert debug["summaries"][0]["injected"] is True

    # raw tail: only the 4 uncompressed rows, as native roles
    tail = [m for m in messages if m["role"] in ("user", "assistant")]
    assert len(tail) == 4 * 2 + 1  # 4 exchanges + current query
    assert tail[-1]["content"] == "what did we talk about?"
    # exchanges 10..13 present, older ones compressed away
    assert not any("question 5" == m["content"] for m in tail)
    assert any("question 10" == m["content"] for m in tail)


async def test_compression_waits_for_full_segment(db, monkeypatch):
    """Fewer than SEGMENT_SIZE unsummarized rows → nothing compressed."""
    import core.utils as utils
    from models.context import Chat, Context
    from models.segment import Segment

    async def fake_llm(messages, model=None, think=False):
        return "summary", 1

    monkeypatch.setattr(utils, "llm_response", fake_llm)
    monkeypatch.setattr(utils, "try_embed", lambda text: [1.0])

    persona = await _mk("shorttest", is_builtin=True)
    chat = await Chat.create(
        title="t", created_by="t", updated_by="t", persona=persona
    )
    for i in range(6):
        await Context.create(
            chat=chat,
            question=f"q{i}",
            answer=f"a{i}",
            persona=persona,
            created_by="t",
            updated_by="t",
        )

    await utils.maybe_compress(chat, SEGMENT_SIZE=10, KEEP_RAW=4)
    assert await Segment.filter(chat=chat).count() == 0


async def test_auto_title_never_clobbers_manual_rename(db, monkeypatch):
    """The title only applies when it's still the raw truncated query —
    a user rename or prior title must survive."""
    import routers.chat as chat_router
    from models.context import Chat

    calls = []

    async def fake_llm(messages, model=None, think=False):
        calls.append(messages)
        return "Generated Title", 5

    monkeypatch.setattr(chat_router, "llm_response", fake_llm)
    async def fake_default():
        return "test-model"

    monkeypatch.setattr(chat_router, "default_model_name", fake_default)

    q = "how does photosynthesis work in deep shade plants?"
    # case 1: default truncated title → gets replaced
    chat = await Chat.create(title=q[:50], created_by="t", updated_by="t")
    await chat_router.maybe_generate_title(chat, q, "an answer")
    await chat.refresh_from_db()
    assert chat.title == "Generated Title"
    assert len(calls) == 1

    # case 2: user already renamed → llm not even called
    chat2 = await Chat.create(
        title="My custom name", created_by="t", updated_by="t"
    )
    await chat_router.maybe_generate_title(chat2, q, "an answer")
    await chat2.refresh_from_db()
    assert chat2.title == "My custom name"
    assert len(calls) == 1
