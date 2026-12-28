"""Ollama registry discovery — pure logic, no HTTP transport concerns.

Two unrelated sources are hidden behind this module: ollama.com/search
(scraped HTML, the only substring search that exists) and the
docker-registry manifest API at registry.ollama.ai (the same protocol
`ollama pull` itself uses — real layer sizes without downloading).
Endpoints translate our hits into API schema; this module never
imports from schema."""

import asyncio
import html as htmlmod
import os
import re
from dataclasses import dataclass

import httpx

REGISTRY = "https://registry.ollama.ai"
SEARCH_PAGE = "https://ollama.com/search"
MANIFEST_ACCEPT = (
    "application/vnd.docker.distribution.manifest.v2+json"
)


@dataclass
class RegistryHit:
    name: str
    size_bytes: int
    origin: str          # official | experimental | community
    fit: str | None      # comfortable | tight | wont_fit | None if unknown
    description: str | None = None


def repo_path(name: str) -> str:
    """Registry repo path for a model name. Bare names live under the
    official `library/` namespace; community models carry their own
    (`x/flux2-klein` → `x/flux2-klein`)."""
    return name if "/" in name else f"library/{name}"


def model_origin(name: str) -> str:
    """Three-tier publisher taxonomy, encoded in the name itself:
    bare = official library, x/ = ollama's experimental sandbox,
    anything else = community user uploads."""
    if "/" not in name:
        return "official"
    if name.startswith("x/"):
        return "experimental"
    return "community"


def total_ram() -> int:
    """Physical memory in bytes. POSIX sysconf covers macOS and Linux."""
    try:
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    except (ValueError, OSError, AttributeError):
        return 0


def fit_verdict(size_bytes: int) -> str | None:
    """Would this model run well here? Cost is file size ×1.25 — weights
    plus KV cache plus compute overhead. Apple Silicon shares RAM with the
    GPU and macOS caps GPU memory well below total, so the thresholds are
    conservative. Unknown size → no verdict."""
    ram = total_ram()
    if not ram or not size_bytes:
        return None
    cost = size_bytes * 1.25
    if cost < ram * 0.5:
        return "comfortable"
    if cost < ram * 0.75:
        return "tight"
    return "wont_fit"


def _hit(name: str, size: int, description: str | None = None) -> RegistryHit:
    return RegistryHit(
        name=name,
        size_bytes=size,
        origin=model_origin(name.split(":")[0]),
        fit=fit_verdict(size),
        description=description,
    )


async def manifest_size(repo: str, tag: str) -> int | None:
    """Sum of layer sizes from the registry manifest — the real download
    size having transferred only a few KB of JSON. None when the manifest
    cannot be read."""
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            r = await client.get(
                f"{REGISTRY}/v2/{repo_path(repo)}/manifests/{tag}",
                headers={"Accept": MANIFEST_ACCEPT},
            )
    except httpx.HTTPError:
        raise  # unreachable registry is the caller's 502, not a miss
    if r.status_code != 200:
        return None
    try:
        return sum(
            layer.get("size", 0) for layer in r.json().get("layers", [])
        )
    except Exception:
        return 0


async def lookup_registry(name: str) -> RegistryHit | None:
    """Exact-tag lookup. None when the model does not exist."""
    base, _, tag = name.partition(":")
    size = await manifest_size(base, tag or "latest")
    if size is None:
        return None
    tag = tag or "latest"
    hit = _hit(base, size)
    hit.name = f"{base}:{tag}"
    return hit


def parse_search_page(html: str) -> list[tuple[str, str | None]]:
    """Model names + one-line descriptions from ollama.com search HTML.
    Result anchors are the only ones carrying the `group grid` card
    class; namespaced community/experimental models are included.
    Degrades to zero results if the site redesigns — never wrong results."""
    chunks = re.findall(
        r'href="/([a-z0-9._-]+(?:/[a-z0-9._-]+)?)" class="group grid(.*?)</a>',
        html,
        re.S,
    )
    entries = []
    for path, chunk in chunks:
        name = (
            path[len("library/"):] if path.startswith("library/") else path
        )
        dm = re.search(
            r'<p class="mt-1 line-clamp-2[^"]*">(.*?)</p>', chunk, re.S
        )
        desc = (
            htmlmod.unescape(re.sub(r"\s+", " ", dm.group(1)).strip())
            if dm
            else None
        )
        entries.append((name, desc))
    return list(dict.fromkeys(entries))


async def search_registry(query: str, limit: int = 10) -> list[RegistryHit]:
    """Substring family search, fit-sorted: comfortable first, unknown
    last. Sizes resolved in parallel from manifests."""
    async with httpx.AsyncClient(timeout=8, follow_redirects=True) as client:
        r = await client.get(SEARCH_PAGE, params={"q": query})
    entries = parse_search_page(r.text)[:limit]
    if not entries:
        return []

    async def size_or_zero(name: str) -> int:
        try:
            size = await manifest_size(name, "latest")
            return size or 0
        except Exception:
            return 0

    names = [n for n, _ in entries]
    descs = dict(entries)
    sizes = await asyncio.gather(*(size_or_zero(n) for n in names))
    hits = [_hit(n, s, descs.get(n)) for n, s in zip(names, sizes)]
    fit_order = {"comfortable": 0, "tight": 1, "wont_fit": 2}
    hits.sort(key=lambda h: fit_order.get(h.fit, 3))
    return hits
