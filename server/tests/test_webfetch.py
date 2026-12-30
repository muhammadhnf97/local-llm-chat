"""URL fetching: detection, injection, failure honesty. Network is
never touched — fetch_page is only tested against the extraction
layer with fixture HTML."""

import pytest

from core.webfetch import find_urls, extract_text

pytestmark = pytest.mark.anyio


def test_find_urls_basic_and_dedup():
    urls = find_urls("see https://a.com/x and https://b.org plus https://a.com/x again")
    assert urls == ["https://a.com/x", "https://b.org"]


def test_find_urls_strips_sentence_punctuation():
    urls = find_urls("check https://a.com/page.")
    assert urls == ["https://a.com/page"]


def test_find_urls_capped_at_three():
    urls = find_urls(" ".join(f"https://x{i}.com" for i in range(6)))
    assert len(urls) == 3


def test_extract_text_strips_boilerplate():
    html = """
    <html><head><title>t</title></head><body>
    <nav>Home | About | Login</nav>
    <article><h1>Real Title</h1>
    <p>The actual content of the page lives right here in this paragraph.</p>
    </article>
    <footer>Copyright 2026, all rights reserved, cookies</footer>
    </body></html>
    """
    text = extract_text(html)
    assert "actual content" in text


async def test_build_messages_injects_web_content(db):
    from core.prompting import build_messages
    from core.webfetch import FetchedPage
    from models.context import Chat

    chat = await Chat.create(title="t", created_by="t", updated_by="t")
    page = FetchedPage("https://a.com", "Page A", "extracted words here", None)
    messages, debug = await build_messages(chat, "what does it say?", web_pages=[page])
    web_msg = next(m for m in messages if "Web content" in str(m.get("content", "")))
    assert "extracted words here" in web_msg["content"]


async def test_build_messages_reports_fetch_failure_honestly(db):
    from core.prompting import build_messages
    from core.webfetch import FetchedPage
    from models.context import Chat

    chat = await Chat.create(title="t", created_by="t", updated_by="t")
    page = FetchedPage("https://dead.com", None, None, "http 404")
    messages, debug = await build_messages(chat, "read this", web_pages=[page])
    web_msg = next(m for m in messages if "Web content" in str(m.get("content", "")))
    assert "COULD NOT BE FETCHED" in web_msg["content"]


async def test_no_urls_means_no_web_section(db):
    from core.prompting import build_messages
    from models.context import Chat

    chat = await Chat.create(title="t", created_by="t", updated_by="t")
    messages, debug = await build_messages(chat, "plain question")
    assert debug["web"] == []


async def _make_chat_with_page(beyond_window=False):
    """A chat with one stored web page; optionally aged past the
    carryover window by trailing exchanges."""
    from models.context import Chat, Context
    from models.webpage import WebPage

    chat = await Chat.create(
        uuid="11111111-1111-1111-1111-111111111111", title="t", tokens=0,
        created_by="u", updated_by="u",
    )
    page_ctx = await Context.create(
        chat=chat, question="check https://x.com", answer="it says hi",
        tokens=1, created_by="u", updated_by="u",
    )
    page = await WebPage.create(
        context=page_ctx, url="https://x.com", title="X",
        text="The x.com page is about teapots and nothing else.",
    )
    if beyond_window:
        for i in range(6):  # past CARRYOVER_WINDOW
            await Context.create(
                chat=chat, question=f"unrelated {i}", answer=f"ans {i}",
                tokens=1, created_by="u", updated_by="u",
            )
    return chat, page


async def test_carryover_recent_window_rides_free(db):
    """A page linked moments ago reaches even a semantically empty
    follow-up — no embedding needed, recency alone carries it."""
    from core.prompting import build_messages

    chat, _ = await _make_chat_with_page()
    messages, debug = await build_messages(chat, "and the second point?")
    injected = "\n".join(
        m["content"] for m in messages if m["role"] == "system"
    )
    assert "teapots" in injected
    entry = next(d for d in debug["web"] if d.get("carryover"))
    assert entry["reason"] == "follow-up window"


async def test_carryover_beyond_window_needs_similarity(db, monkeypatch):
    """Past the window, no embedding agreement means no injection —
    topic drift must not resurrect stale pages."""
    import core.prompting as prompting
    from core.prompting import build_messages

    chat, _ = await _make_chat_with_page(beyond_window=True)
    monkeypatch.setattr(
        prompting, "try_embed", lambda text: [0.0, 1.0] + [0.0] * 766
    )
    messages, debug = await build_messages(chat, "what is a teapot?")
    injected = "\n".join(
        m["content"] for m in messages if m["role"] == "system"
    )
    assert "teapots and nothing else" not in injected


async def test_carryover_beyond_window_similarity_injects(db, monkeypatch):
    """The same aged page returns when query and page embeddings align —
    relevance earns re-entry, exactly like RAG hits."""
    import core.prompting as prompting
    from core.prompting import build_messages

    chat, page = await _make_chat_with_page(beyond_window=True)
    page.embedding = [1.0] + [0.0] * 767
    await page.save()
    monkeypatch.setattr(
        prompting, "try_embed", lambda text: [1.0] + [0.0] * 767
    )
    messages, debug = await build_messages(chat, "tell me more about it")
    injected = "\n".join(
        m["content"] for m in messages if m["role"] == "system"
    )
    assert "teapots" in injected
    entry = next(d for d in debug["web"] if d.get("carryover"))
    assert entry["reason"] == "similarity"


async def test_carryover_never_duplicates_fresh_fetch(db, monkeypatch):
    """Re-pasting a link fresh-fetches it; the stored copy must not
    double-inject alongside."""
    import core.prompting as prompting
    from core.prompting import build_messages
    from core.webfetch import FetchedPage

    monkeypatch.setattr(prompting, "try_embed", lambda text: None)
    chat, _ = await _make_chat_with_page()
    fresh = FetchedPage(url="https://x.com", title="X",
                        text="freshly fetched teapots", error=None)
    messages, debug = await build_messages(
        chat, "check https://x.com again", web_pages=[fresh]
    )
    injected = "\n".join(
        m["content"] for m in messages if m["role"] == "system"
    )
    assert injected.count("[source: https://x.com") == 1
    assert not any(d.get("carryover") for d in debug["web"])


def test_extract_figcaptions_basic():
    from core.webfetch import extract_figcaptions
    html = """
    <figure><img src="a.webp"><figcaption>PT Example Corp</figcaption></figure>
    <p>other text</p>
    """
    assert extract_figcaptions(html) == ["PT Example Corp"]


def test_extract_figcaptions_nested_markup_not_glued():
    """Caption text split across inner spans must stay readable —
    stripping tags without separators glues words together."""
    from core.webfetch import extract_figcaptions
    html = '<figcaption><span>PT Example Corp</span><span>BRAND</span></figcaption>'
    assert extract_figcaptions(html) == ["PT Example Corp BRAND"]


def test_extract_figcaptions_dedupes_marquee_copies():
    """Logo marquees duplicate items for the scroll illusion — each
    caption must survive only once."""
    from core.webfetch import extract_figcaptions
    html = '<figcaption>Same Name</figcaption>' * 3
    assert extract_figcaptions(html) == ["Same Name"]


def test_extract_figcaptions_skips_empty_and_caps():
    from core.webfetch import extract_figcaptions, MAX_CAPTIONS_PER_PAGE
    assert extract_figcaptions('<figcaption><img src=x></figcaption>') == []
    html = "".join(f"<figcaption>cap {i}</figcaption>" for i in range(40))
    assert len(extract_figcaptions(html)) == MAX_CAPTIONS_PER_PAGE
