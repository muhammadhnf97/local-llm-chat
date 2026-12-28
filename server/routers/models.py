import shutil
import sys
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from core.llm import MODEL as FALLBACK_MODEL
from models.llm import LLMModel, default_model
from core.registry import lookup_registry, search_registry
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




@router.get("/models/search", response_model=list[ModelLookup])
async def search_models(q: str, limit: int = 10):
    """Substring search over the ollama registry. There is no official
    search API — this parses the server-rendered HTML of ollama.com/search
    (see core/registry), degrading to zero results if the markup changes."""
    query = q.strip().lower()
    if len(query) < 2:
        return []
    try:
        hits = await search_registry(query, limit)
    except httpx.HTTPError:
        raise HTTPException(502, "cannot reach ollama.com")
    return [
        ModelLookup(
            query=q,
            exists=True,
            name=h.name,
            size_bytes=h.size_bytes,
            fit=h.fit,
            origin=h.origin,
            description=h.description,
        )
        for h in hits
    ]


@router.get("/models/lookup", response_model=ModelLookup)
async def lookup_model(q: str):
    """Does this exact model:tag exist? Uses the same docker-registry
    manifest API that `ollama pull` itself uses — a HEAD-equivalent
    check without downloading anything."""
    name = q.strip().lower()
    if not name:
        return ModelLookup(query=q, exists=False)
    try:
        hit = await lookup_registry(name)
    except httpx.HTTPError:
        raise HTTPException(502, "cannot reach the ollama registry")
    if hit is None:
        return ModelLookup(query=q, exists=False)
    return ModelLookup(
        query=q,
        exists=True,
        name=hit.name,
        size_bytes=hit.size_bytes,
        fit=hit.fit,
        origin=hit.origin,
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
