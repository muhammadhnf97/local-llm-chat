from pydantic import BaseModel


class PersonaOut(BaseModel):
    id: int
    name: str
    prompt: str
    description: str | None
    model: str | None
    effective_model: str | None = None  # model override or global default
    is_builtin: bool
    avatar_url: str | None = None


class PersonaCreate(BaseModel):
    name: str
    prompt: str
    description: str | None = None
    model: str | None = None
    avatar: str | None = None  # data-URL; validated + size-capped server-side


class PersonaUpdate(BaseModel):
    name: str | None = None
    prompt: str | None = None
    description: str | None = None
    model: str | None = None
    avatar: str | None = None  # None=keep, ""=clear, data-URL=set


class ChatPersonaInfo(BaseModel):
    id: int
    name: str
    is_builtin: bool
    avatar_url: str | None = None
    model: str | None = None
