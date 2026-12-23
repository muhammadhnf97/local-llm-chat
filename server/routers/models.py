import httpx
from fastapi import APIRouter, HTTPException

from core.llm import MODEL as FALLBACK_MODEL
from models.llm import LLMModel, default_model
from schema.llm import ModelInfo, ModelUpdate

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
        prompt=m.prompt,
        is_default=m.is_default,
        enabled=m.enabled,
    )


@router.get("/models", response_model=list[ModelInfo])
async def list_models():
    """Sync from Ollama, then return stored models."""
    try:
        await sync_models()
    except httpx.HTTPError:
        pass  # Ollama down — serve whatever is already in the DB
    models = await LLMModel.all().order_by("name")
    return [
        to_info(m) for m in models if "completion" in (m.capabilities or [])
    ]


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
    if "prompt" in body.model_fields_set:
        model.prompt = body.prompt or None
    await model.save()
    return to_info(model)
