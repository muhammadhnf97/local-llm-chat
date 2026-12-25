from pydantic import BaseModel


class ModelInfo(BaseModel):
    name: str
    capabilities: list[str]
    is_default: bool
    enabled: bool


class ModelUpdate(BaseModel):
    is_default: bool | None = None
    enabled: bool | None = None
