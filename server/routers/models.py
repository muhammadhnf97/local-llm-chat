import shutil
import sys
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from core.llm import MODEL as FALLBACK_MODEL
from models.llm import LLMModel, default_model
from schema.llm import ModelInfo, ModelLookup, ModelPull, ModelUpdate, OllamaStatus

router = APIRouter(tags=["models"])

OLLAMA_URL = "http://localhost:11434"


async def _ollama(path: str, payload: dict | None = None) -> dict:
    async with httpx.AsyncClient(base_url=OLLAMA_URL, timeout=10) as client:
        if payload is None:
            r = await client.get(path)
        else:
            r = await client.post(path, json=payload)
    r.raise_for_status()
    return r.json()


async def sync_models() -> None:
    """Upsert DB rows from `ollama list` + per-model capabilities."""
    tags = await _ollama("/api/tags")
    names = [m["name"] for m in tags.get("models", [])]
    for name in names:
        try:
            info = await _ollama("/api/show", {"model": name})
            caps = info.get("capabilities") or ["completion"]
        except httpx.HTTPError:
            caps = ["completion"]
        await LLMModel.update_or_create(
            name=name, defaults={"capabilities": caps}
        )


async def default_model_name() -> str:
    model = await default_model()
    return model.name if model else FALLBACK_MODEL


def to_info(m: LLMModel) -> ModelInfo:
    return ModelInfo(
        name=m.name,
        capabilities=m.capabilities or [],
        is_default=m.is_default,
        enabled=m.enabled,
    )


def _ollama_installed() -> bool:
    if shutil.which("ollama"):
        return True
    if sys.platform == "darwin":
        return Path("/Applications/Ollama.app").exists()
    return False


_DOWNLOAD_URLS = {
    "darwin": "https://ollama.com/download/Ollama.dmg",
    "win32": "https://ollama.com/download/OllamaSetup.exe",
}


@router.get("/ollama/status", response_model=OllamaStatus)
async def ollama_status():
    """Is Ollama installed, and is it running? The models tab uses this
    to offer the official installer when nothing is there."""
    version = None
    try:
        async with httpx.AsyncClient(
            base_url=OLLAMA_URL, timeout=1.5
        ) as client:
            r = await client.get("/api/version")
            if r.status_code == 200:
                version = r.json().get("version")
    except httpx.HTTPError:
        pass
    return OllamaStatus(
        running=version is not None,
        version=version,
        installed=_ollama_installed(),
        download_url=_DOWNLOAD_URLS.get(
            sys.platform, "https://ollama.com/download"
        ),
    )


@router.get("/models", response_model=list[ModelInfo])
async def list_models(cap: str = "completion"):
    """Return stored models having the given capability — `completion`
    (chat models, the default) or `image` (image generators). Syncs from
    Ollama only on first run — model inventory changes rarely, and the
    manual sync button covers it."""
    if not await LLMModel.exists():
        try:
            await sync_models()
        except httpx.HTTPError:
            pass  # Ollama down — empty list until a manual sync
    models = await LLMModel.all().order_by("name")
    return [to_info(m) for m in models if cap in (m.capabilities or [])]


@router.post("/models/sync", response_model=list[ModelInfo])
async def sync_models_endpoint():
    """Manual Ollama check — pull model list + capabilities into the DB."""
    try:
        await sync_models()
    except httpx.HTTPError as e:
        raise HTTPException(502, f"cannot reach Ollama: {e}")
    models = await LLMModel.all().order_by("name")
    return [
        to_info(m) for m in models if "completion" in (m.capabilities or [])
    ]


@router.delete("/models/{name:path}", status_code=204)
async def delete_model(name: str):
    """Uninstall a model: remove the weights from Ollama and the DB row.
    A missing Ollama entry is tolerated — the DB row is still cleaned up.
    If the default model is deleted, the first enabled model is promoted."""
    try:
        async with httpx.AsyncClient(base_url=OLLAMA_URL, timeout=30) as client:
            r = await client.request(
                "DELETE", "/api/delete", json={"model": name}
            )
    except httpx.HTTPError as e:
        raise HTTPException(502, f"cannot reach Ollama: {e}")
    if r.status_code not in (200, 404):
        raise HTTPException(502, f"ollama delete failed: {r.text[:200]}")

    model = await LLMModel.get_or_none(name=name)
    if not model:
        return
    was_default = model.is_default
    await model.delete()
    if was_default:
        nxt = await LLMModel.filter(enabled=True).first()
        if nxt:
            nxt.is_default = True
            await nxt.save()


@router.patch("/models/{name:path}", response_model=ModelInfo)
async def update_model(name: str, body: ModelUpdate):
    model = await LLMModel.get_or_none(name=name)
    if not model:
        raise HTTPException(404, "model not found")
    if body.is_default is not None:
        if body.is_default:
            await LLMModel.filter(is_default=True).update(is_default=False)
        model.is_default = body.is_default
    if body.enabled is not None:
        model.enabled = body.enabled
    await model.save()
    return to_info(model)




REGISTRY = "https://registry.ollama.ai"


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
        import os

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


@router.get("/models/search", response_model=list[ModelLookup])
async def search_models(q: str, limit: int = 10):
    """Substring search over the ollama registry. There is no official
    search API — this parses the server-rendered HTML of ollama.com/search,
    then resolves real sizes in parallel from the manifest API. If the
    site's markup ever changes, this degrades to zero results (the exact
    `lookup` path is unaffected)."""
    import asyncio as aio
    import html as htmlmod
    import re as re_mod

    query = q.strip().lower()
    if len(query) < 2:
        return []
    try:
        async with httpx.AsyncClient(
            timeout=8, follow_redirects=True
        ) as client:
            r = await client.get(
                "https://ollama.com/search", params={"q": query}
            )
    except httpx.HTTPError:
        raise HTTPException(502, "cannot reach ollama.com")
    # each result anchor opens a card chunk ending at the next </a>;
    # the chunk carries the publisher path plus the one-line description
    chunks = re_mod.findall(
        r'href="/([a-z0-9._-]+(?:/[a-z0-9._-]+)?)" class="group grid(.*?)</a>',
        r.text,
        re_mod.S,
    )
    entries = []
    for path, chunk in chunks:
        name = path[len("library/"):] if path.startswith("library/") else path
        dm = re_mod.search(
            r'<p class="mt-1 line-clamp-2[^"]*">(.*?)</p>', chunk, re_mod.S
        )
        desc = (
            htmlmod.unescape(re_mod.sub(r"\s+", " ", dm.group(1)).strip())
            if dm
            else None
        )
        entries.append((name, desc))
    entries = list(dict.fromkeys(entries))[:limit]
    if not entries:
        return []

    async def size_of(name: str) -> int:
        try:
            async with httpx.AsyncClient(timeout=6) as client:
                mr = await client.get(
                    f"{REGISTRY}/v2/{repo_path(name)}/manifests/latest",
                    headers={
                        "Accept": "application/vnd.docker.distribution.manifest.v2+json"
                    },
                )
            if mr.status_code != 200:
                return 0
            return sum(
                layer.get("size", 0)
                for layer in mr.json().get("layers", [])
            )
        except Exception:
            return 0

    names = [n for n, _ in entries]
    descs = dict(entries)
    sizes = await aio.gather(*(size_of(n) for n in names))
    results = [
        ModelLookup(
            query=q,
            exists=True,
            name=n,
            size_bytes=s,
            fit=fit_verdict(s),
            origin=model_origin(n),
            description=descs.get(n),
        )
        for n, s in zip(names, sizes)
    ]
    fit_order = {"comfortable": 0, "tight": 1, "wont_fit": 2}
    results.sort(key=lambda r: fit_order.get(r.fit, 3))
    return results


@router.get("/models/lookup", response_model=ModelLookup)
async def lookup_model(q: str):
    """Does this model exist in the Ollama registry? Uses the same
    docker-registry manifest API that `ollama pull` itself uses —
    a HEAD-equivalent check without downloading anything. Sizes come
    from the real layer metadata."""
    name = q.strip().lower()
    if not name:
        return ModelLookup(query=q, exists=False)
    base, _, tag = name.partition(":")
    tag = tag or "latest"
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            r = await client.get(
                f"{REGISTRY}/v2/{repo_path(base)}/manifests/{tag}",
                headers={
                    "Accept": "application/vnd.docker.distribution.manifest.v2+json"
                },
            )
    except httpx.HTTPError:
        raise HTTPException(502, "cannot reach the ollama registry")
    if r.status_code != 200:
        return ModelLookup(query=q, exists=False)
    try:
        manifest = r.json()
        size = sum(
            layer.get("size", 0) for layer in manifest.get("layers", [])
        )
    except Exception:
        size = 0
    return ModelLookup(
        query=q,
        exists=True,
        name=f"{base}:{tag}",
        size_bytes=size,
        fit=fit_verdict(size),
        origin=model_origin(base),
    )


@router.post("/models/pull")
async def pull_model(body: ModelPull):
    """Pull a model from the Ollama registry, streaming progress as SSE.
    Client disconnect cancels the download."""
    import json as jsonlib

    async def events():
        try:
            async with httpx.AsyncClient(
                base_url=OLLAMA_URL, timeout=None
            ) as client:
                async with client.stream(
                    "POST", "/api/pull", json={"name": body.name}
                ) as r:
                    if r.status_code != 200:
                        err = jsonlib.dumps({"error": f"ollama returned {r.status_code}"})
                        yield f"data: {err}\n\n"
                        return
                    async for line in r.aiter_lines():
                        if not line:
                            continue
                        try:
                            chunk = jsonlib.loads(line)
                        except jsonlib.JSONDecodeError:
                            continue
                        out = {
                            "status": chunk.get("status"),
                            "digest": chunk.get("digest"),
                            "total": chunk.get("total"),
                            "completed": chunk.get("completed"),
                        }
                        yield f"data: {jsonlib.dumps(out)}\n\n"
                        if chunk.get("status") == "success":
                            break
            # register in the DB immediately — no manual sync needed
            try:
                await sync_models()
            except httpx.HTTPError:
                pass
            yield f"data: {jsonlib.dumps({'status': 'done'})}\n\n"
        except httpx.HTTPError as e:
            yield f"data: {jsonlib.dumps({'error': str(e)})}\n\n"

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
