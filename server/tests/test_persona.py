"""DB-backed tests: persona routing, seeding, avatar validation rules."""

import base64

import pytest
from tortoise import Tortoise

from models.context import Chat, Context
from models.persona import Persona
from routers.chat import route_persona
from core.personas import default_persona

PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ"
    "AAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


async def make_chat() -> Chat:
    return await Chat.create(
        title="test", created_by="user", updated_by="user"
    )


async def make_persona(name: str) -> Persona:
    return await Persona.create(
        name=name, prompt="p", created_by="user", updated_by="user"
    )


async def test_default_persona_seeds_builtin(db):
    p = await default_persona()
    assert p.is_builtin
    from core.personas import ASSISTANT_1

    assert p.name == ASSISTANT_1["name"]


async def test_route_falls_back_to_default(db):
    chat = await make_chat()
    p = await route_persona(chat)
    assert p.is_builtin


async def test_route_uses_chat_persona(db):
    custom = await make_persona("teacher")
    chat = await make_chat()
    chat.persona = custom
    await chat.save()
    p = await route_persona(chat)
    assert p.id == custom.id


async def test_route_forced_persists_to_chat(db):
    custom = await make_persona("auditor")
    chat = await make_chat()
    p = await route_persona(chat, custom.id)
    assert p.id == custom.id
    await chat.refresh_from_db()
    assert chat.persona_id == custom.id


async def test_route_forced_unknown_falls_back(db):
    chat = await make_chat()
    p = await route_persona(chat, 9999)
    assert p.is_builtin


async def test_delete_persona_detaches_rows(db):
    """Deleting a persona must not 500 — FK cleanup uses persona_id."""
    from fastapi import HTTPException

    from routers.personas import delete_persona

    custom = await make_persona("temp")
    chat = await make_chat()
    chat.persona = custom
    await chat.save()
    ctx = await Context.create(
        chat=chat,
        question="q",
        answer="a",
        persona=custom,
        tokens=1,
        created_by="user",
        updated_by="user",
    )
    result = await delete_persona(custom.id)
    assert result["deleted"] is True
    await chat.refresh_from_db()
    await ctx.refresh_from_db()
    assert chat.persona_id is None
    assert ctx.persona_id is None

    # builtin is protected
    builtin = await default_persona()
    with pytest.raises(HTTPException):
        await delete_persona(builtin.id)


async def test_apply_avatar_rejects_non_image(db):
    from fastapi import HTTPException

    from routers.personas import _apply_avatar

    p = await make_persona("avi")
    fake = base64.b64encode(b"not an image at all").decode()
    with pytest.raises(HTTPException):
        await _apply_avatar(p, f"data:image/png;base64,{fake}")


async def test_apply_avatar_accepts_valid(db, tmp_path, monkeypatch):
    import core.images as images
    import routers.personas as personas_router

    monkeypatch.setattr(images, "UPLOAD_DIR", tmp_path)
    monkeypatch.setattr(personas_router, "UPLOAD_DIR", tmp_path)
    p = await make_persona("avi2")
    await personas_router._apply_avatar(p, f"data:image/png;base64,{PNG_B64}")
    assert p.avatar is not None
    assert p.avatar.startswith("persona-avi2-")
    assert (tmp_path / p.avatar).is_file()

    # clearing removes the file
    old = p.avatar
    await personas_router._apply_avatar(p, "")
    assert p.avatar is None
    assert not (tmp_path / old).exists()


async def test_persona_prompt_has_name_anchor(db):
    from core.personas import persona_prompt

    p = await make_persona("Perlica")
    assert persona_prompt(p) == "You are Perlica. p"


async def test_forced_persona_ignored_once_chat_has_messages(db):
    """Locking: persona_id in a request only applies to a fresh chat — a
    foreign voice in the raw tail is indistinguishable from the model's own."""
    from models.context import Chat, Context
    from models.persona import Persona
    from routers.chat import route_persona

    other = await Persona.create(
        name="latecomer", prompt="x", created_by="t", updated_by="t"
    )
    builtin = await Persona.create(
        name="builtin", prompt="x", is_builtin=True,
        created_by="t", updated_by="t",
    )
    chat = await Chat.create(title="t", created_by="t", updated_by="t")
    await Context.create(
        chat=chat, question="q", answer="a",
        created_by="t", updated_by="t",
    )

    chosen = await route_persona(chat, forced_id=other.id)
    assert chosen.id == builtin.id
    await chat.refresh_from_db()
    assert chat.persona_id != other.id


async def test_list_personas_endpoint_returns_builtin(db):
    from routers.personas import list_personas

    result = await list_personas()
    assert any(p.is_builtin for p in result)
