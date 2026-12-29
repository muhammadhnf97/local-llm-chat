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
