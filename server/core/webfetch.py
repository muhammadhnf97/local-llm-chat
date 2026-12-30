"""Direct URL fetching — the provider-free layer of internet access.

When the user pastes a link, no search index is involved anywhere:
the server downloads exactly that page over plain HTTP, extracts the
readable text, and injects it as evidence for the current message.
Fetched content is ephemeral context — it is never indexed into
memory (the exchange itself indexes as usual, question + answer only).

Failure philosophy matches the memory system: degrade visibly, never
silently. A page that cannot be fetched is reported to the model as
such — an uninformed model hallucinates; an informed one says so."""

import re
from dataclasses import dataclass, field
from html import unescape
from urllib.parse import urljoin

import httpx
import trafilatura

URL_RE = re.compile(r"https?://[^\s<>\"')\]]+")
MAX_URLS_PER_MESSAGE = 3   # more is almost always paste-accident, not intent
FETCH_TIMEOUT = 10         # seconds per page — slow sites don't deserve the wait
MAX_PAGE_CHARS = 4000      # injected cap per page — the token-economics valve
MAX_IMAGES_PER_PAGE = 20   # content images with alt text — the relevance filter
MAX_DOWNLOAD_BYTES = 3 * 1024 * 1024  # skip absurd payloads
MAX_CAPTIONS_PER_PAGE = 30  # figcaption supplement — enough for any real page, noise-proof

_HEADERS = {
    # a plain browser UA — some hosts serve simplified or blocked pages
    # to obvious bot agents; we are, after all, acting as the user's browser
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
    )
}


_ATTR_RE = re.compile(r'(\w+)\s*=\s*["\']([^"\']*)["\']')


def extract_images(xml: str, base_url: str) -> list[dict]:
    """Content images worth showing the user, from trafilatura's xml
    extraction — graphics INSIDE the article content area only. This is
    the structural ad filter: banners and sidebar noise live outside
    the content region and never reach this list at all (verified:
    an ad-heavy page yields zero, correctly). Within the content area,
    the user's rule applies: real alt text or skip."""
    out = []
    for tag in re.findall(r"<graphic\s[^>]*>", xml):
        attrs = dict(_ATTR_RE.findall(tag))
        alt = (attrs.get("alt") or "").strip()
        src = attrs.get("src") or attrs.get("data-src") or ""
        if not alt or not src or src.startswith("data:"):
            continue
        if re.search(r"\.svg(\.|$)", src):
            continue  # icons and logos — never content
        url = urljoin(base_url, src.replace("&amp;", "&"))
        if not url.startswith("http"):
            continue
        if not any(i["url"] == url for i in out):
            out.append({"url": url, "alt": alt[:200]})
        if len(out) >= MAX_IMAGES_PER_PAGE:
            break
    return out


def extract_figure_pairs(html: str, base_url: str) -> list[dict]:
    """<figure> blocks pairing an <img> with a non-empty <figcaption> —
    the semantic HTML pattern for "image plus its meaning". This is the
    generalized relevance rule: an image is evidence when it carries ANY
    text, alt OR caption. Logo walls flip the usual semantics — there the
    image IS the content and the caption is its evidence, with alt
    deliberately empty (the accessible name lives in the caption), so the
    alt-only rule was blind to exactly the images that mattered (measured:
    dgos.id's 21 customer logos, every alt empty, every caption a client
    name). Scans raw html rather than trafilatura xml because prose
    extraction drops figure grids entirely — but the figure+figcaption
    pair is content-shaped by HTML semantics, so the ad hole stays shut:
    banners are divs, not captioned figures. Caption is returned in the
    alt field — same display role, no schema change."""
    out = []
    for block in re.findall(r"<figure[^>]*>(.*?)</figure>", html, re.S | re.I):
        img = re.search(r"<img[^>]*?(?:src|data-src)=\"([^\"]+)\"", block)
        cap = re.search(r"<figcaption[^>]*>(.*?)</figcaption>", block, re.S | re.I)
        if not img or not cap:
            continue
        caption = unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", cap.group(1)))).strip()
        src = img.group(1).replace("&amp;", "&")
        if not caption or src.startswith("data:"):
            continue
        if re.search(r"\.svg(\.|$)", src):
            continue  # icons — never content
        url = urljoin(base_url, src)
        if not url.startswith("http"):
            continue
        if not any(i["url"] == url for i in out):
            out.append({"url": url, "alt": caption[:200]})
    return out


@dataclass
class FetchedPage:
    url: str
    title: str | None
    text: str | None       # extracted readable text, capped — None if extraction failed
    error: str | None      # why there's no text: http status, timeout, extraction failure
    images: list[dict] = field(default_factory=list)  # {url, alt} — alt-carrying content images
    embedding: list[float] | None = None  # carryover gate input — transient, never sent anywhere


def find_urls(text: str) -> list[str]:
    """URLs in a user message, deduped in order, capped. Trailing
    punctuation is stripped — 'check https://x.com.' ends the sentence,
    not the host."""
    raw = URL_RE.findall(text)
    cleaned = []
    for u in raw:
        u = u.rstrip(".,;:!?…")
        if u not in cleaned:
            cleaned.append(u)
    return cleaned[:MAX_URLS_PER_MESSAGE]


def extract_text(html: str) -> str | None:
    """Boilerplate-stripped readable text via trafilatura — the hard
    problem of separating article from navigation/ads/footer, solved
    by people who measured it. Returns None when nothing usable
    emerges (JS-walled pages land here)."""
    return trafilatura.extract(
        html,
        include_links=True,
        include_comments=False,
        include_tables=True,
    )


def extract_figcaptions(html: str) -> list[str]:
    """Text inside <figcaption> elements anywhere in the raw HTML.

    Why this exists: prose extraction only keeps article-shaped text.
    Real meaning often lives in figure captions instead — client-logo
    walls, image captions, chart labels — and is dropped wholesale even
    when it is plain server-rendered text (measured: dgos.id's entire
    21-customer portfolio, plain visible text, deleted because it sits
    in a <figure> grid rather than paragraphs). Captions are inherently
    content-shaped — nav/footers/ads almost never use them — so scanning
    the raw HTML does not reopen the ad hole that graphic harvesting had
    to stay inside the content area to avoid.

    Two shape hazards handled here: captions nest markup (a name plus a
    brand on separate spans) — inner tags must become spaces or words
    glue together; and marquee widgets duplicate their items for the
    infinite-scroll illusion — hence dedupe."""
    caps = []
    for raw in re.findall(r"<figcaption[^>]*>(.*?)</figcaption>", html, re.S | re.I):
        txt = re.sub(r"<[^>]+>", " ", raw)
        txt = unescape(re.sub(r"\s+", " ", txt)).strip()
        if txt and txt not in caps:
            caps.append(txt)
        if len(caps) >= MAX_CAPTIONS_PER_PAGE:
            break
    return caps


async def fetch_page(url: str) -> FetchedPage:
    """One page, end to end: download, extract, cap. Never raises —
    every failure mode lands in .error instead, so the caller can
    inform the model rather than die."""
    try:
        async with httpx.AsyncClient(
            timeout=FETCH_TIMEOUT,
            follow_redirects=True,
            headers=_HEADERS,
        ) as client:
            r = await client.get(url)
    except httpx.TimeoutException:
        return FetchedPage(url, None, None, "timed out")
    except httpx.HTTPError as e:
        return FetchedPage(url, None, None, f"unreachable: {type(e).__name__}")

    if r.status_code != 200:
        return FetchedPage(url, None, None, f"http {r.status_code}")
    if len(r.content) > MAX_DOWNLOAD_BYTES:
        return FetchedPage(url, None, None, "page too large")

    text = extract_text(r.text)
    xml = trafilatura.extract(
        r.text, include_images=True, output_format="xml"
    ) or ""
    if not text:
        return FetchedPage(
            url, None, None, "no readable content (likely js-rendered)"
        )

    title = None
    m = re.search(r"<title[^>]*>(.*?)</title>", r.text, re.S | re.I)
    if m:
        title = re.sub(r"\s+", " ", m.group(1)).strip()[:120]

    capped = text[:MAX_PAGE_CHARS]
    captions = extract_figcaptions(r.text)
    if captions:
        # appended AFTER the prose cap — captions must neither consume the
        # prose budget nor be cut by it; they are small and self-capped
        capped += (
            "\n\n[image captions on this page]\n" + "\n".join(captions)
        )
    # two harvest paths, one rule — images with text evidence: alt-carrying
    # content graphics (article extraction) + captioned figures (raw html)
    images = extract_images(xml, str(r.url))
    for pair in extract_figure_pairs(r.text, str(r.url)):
        if not any(i["url"] == pair["url"] for i in images):
            images.append(pair)
        if len(images) >= MAX_IMAGES_PER_PAGE:
            break
    return FetchedPage(
        url, title, capped, None,
        images=images[:MAX_IMAGES_PER_PAGE],
    )
