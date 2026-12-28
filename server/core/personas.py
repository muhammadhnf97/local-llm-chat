"""Persona domain helpers — seeding, fallback resolution, prompt
anchoring. Pure logic shared by the chat and personas routers;
no HTTP here."""

from models.persona import Persona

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


async def ensure_personas():
    """Seed builtin personas on first use."""
    if await Persona.exists():
        return
    await Persona.create(
        **ASSISTANT_1, created_by="system", updated_by="system"
    )


async def default_persona() -> Persona:
    """The builtin fallback persona (assistant-1), seeding if needed."""
    await ensure_personas()
    p = await Persona.get_or_none(is_builtin=True)
    if not p:
        p = await Persona.all().order_by("id").first()
    return p


def persona_prompt(p: Persona) -> str:
    """System prompt with identity anchor — the model must know its own
    name or it can't tell itself apart from the user."""
    return f"You are {p.name}. {p.prompt.strip()}"


def avatar_url(p: Persona) -> str | None:
    # the filename embeds a per-upload uuid, so it cache-busts naturally
    return f"/personas/{p.id}/avatar?v={p.avatar}" if p.avatar else None
