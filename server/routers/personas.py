import uuid

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from core.images import UPLOAD_DIR, decode_image, delete_upload, save_named_upload
from models.context import Chat, Context
from models.llm import default_model
from models.persona import Persona
from schema.persona import (
    ChatPersonaInfo,
    PersonaCreate,
    PersonaOut,
    PersonaUpdate,
)

router = APIRouter(tags=["personas"])

ASSISTANT_1 = {
    "name": "Assistant",
    "prompt": "You are a helpful general-purpose assistant.",
    "description": (
        "general assistant — answers anything, the default fallback "
        "when no other persona fits"
    ),
    "model": None,
    "is_builtin": True,
}


async def default_persona() -> Persona:
    """The builtin fallback persona (assistant-1), seeding if needed."""
    await ensure_personas()
    p = await Persona.get_or_none(is_builtin=True)
    if not p:
        p = await Persona.all().order_by("id").first()
    return p


async def ensure_personas():
    """Seed builtin personas on first use."""
    if await Persona.exists():
        return
    await Persona.create(
        **ASSISTANT_1, created_by="system", updated_by="system"
    )


def persona_prompt(p: Persona) -> str:
    """System prompt with identity anchor — the model must know its own
    name or it can't tell itself apart from the user."""
    return f"You are {p.name}. {p.prompt.strip()}"


def avatar_url(p: Persona) -> str | None:
    # the filename embeds a per-upload uuid, so it cache-busts naturally
    return f"/personas/{p.id}/avatar?v={p.avatar}" if p.avatar else None


async def _out(p: Persona) -> PersonaOut:
    fallback = await default_model()
    return PersonaOut(
        id=p.id,
        name=p.name,
        prompt=p.prompt,
        description=p.description,
        model=p.model,
        effective_model=p.model or (fallback.name if fallback else None),
        is_builtin=p.is_builtin,
        avatar_url=avatar_url(p),
    )


async def _apply_avatar(p: Persona, raw: str | None):
    """raw: None=keep, ""=clear, otherwise a data-URL/bare base64 image."""
    if raw is None:
        return
    decoded = None
    if raw != "":
        decoded = decode_image(raw)
        if not decoded:
            raise HTTPException(
                400, "avatar must be a png/jpg/gif/webp image under 1 MB"
            )
    if p.avatar:
        delete_upload(p.avatar)
        p.avatar = None
    if decoded:
        mime, b64 = decoded
        p.avatar = save_named_upload(b64, mime, f"persona-{p.name}")


@router.get("/personas", response_model=list[PersonaOut])
async def list_personas():
    await ensure_personas()
    return [
        await _out(p)
        for p in await Persona.all().order_by("-is_builtin", "name")
    ]


@router.post("/personas", response_model=PersonaOut)
async def create_persona(body: PersonaCreate):
    if await Persona.exists(name=body.name):
        raise HTTPException(409, "persona name already exists")
    p = await Persona.create(
        name=body.name,
        prompt=body.prompt,
        description=body.description,
        model=body.model,
        is_builtin=False,
        created_by="user",
        updated_by="user",
    )
    await _apply_avatar(p, body.avatar)
    if p.avatar:
        await p.save()
    return await _out(p)


@router.patch("/personas/{persona_id}", response_model=PersonaOut)
async def update_persona(persona_id: int, body: PersonaUpdate):
    p = await Persona.get_or_none(id=persona_id)
    if not p:
        raise HTTPException(404, "persona not found")
    if body.name is not None:
        if body.name != p.name and await Persona.exists(name=body.name):
            raise HTTPException(409, "persona name already exists")
        p.name = body.name
    if body.prompt is not None:
        p.prompt = body.prompt
    if body.description is not None:
        p.description = body.description
    if body.model is not None:
        p.model = body.model
    await _apply_avatar(p, body.avatar)
    p.updated_by = "user"
    await p.save()
    return await _out(p)


@router.delete("/personas/{persona_id}")
async def delete_persona(persona_id: int):
    p = await Persona.get_or_none(id=persona_id)
    if not p:
        raise HTTPException(404, "persona not found")
    if p.is_builtin:
        raise HTTPException(400, "builtin persona cannot be deleted")
    if p.avatar:
        delete_upload(p.avatar)
    await Chat.filter(persona_id=p.id).update(persona_id=None)
    await Context.filter(persona_id=p.id).update(persona_id=None)
    await p.delete()
    return {"id": persona_id, "deleted": True}


class ChatPersonaSet(BaseModel):
    persona_id: int | None = None


@router.patch("/chat/{chat_uuid}/persona", response_model=ChatPersonaInfo | None)
async def set_chat_persona(chat_uuid: uuid.UUID, body: ChatPersonaSet):
    """Assign the single persona for a conversation (null = default)."""
    chat = await Chat.get_or_none(uuid=chat_uuid)
    if not chat:
        raise HTTPException(404, "chat not found")
    if await Context.exists(chat=chat):
        raise HTTPException(
            400, "persona is locked once the conversation has messages"
        )
    if body.persona_id is None:
        chat.persona = None
    else:
        p = await Persona.get_or_none(id=body.persona_id)
        if not p:
            raise HTTPException(404, "persona not found")
        chat.persona = p
    await chat.save()
    if not chat.persona:
        return None
    return ChatPersonaInfo(
        id=chat.persona.id,
        name=chat.persona.name,
        is_builtin=chat.persona.is_builtin,
        avatar_url=avatar_url(chat.persona),
        model=chat.persona.model,
    )


_AVATAR_MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
}


@router.get("/personas/{persona_id}/avatar")
async def get_avatar(persona_id: int):
    p = await Persona.get_or_none(id=persona_id)
    path = UPLOAD_DIR / p.avatar if p and p.avatar else None
    if not p or not path or not path.is_file():
        raise HTTPException(404, "avatar not found")
    return FileResponse(
        path, media_type=_AVATAR_MIME.get(path.suffix.lower(), "image/png")
    )
