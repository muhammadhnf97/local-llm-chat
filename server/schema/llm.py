from pydantic import BaseModel


class ModelInfo(BaseModel):
    name: str
    capabilities: list[str]
    is_default: bool
    enabled: bool


class ModelUpdate(BaseModel):
    is_default: bool | None = None
    enabled: bool | None = None


class OllamaStatus(BaseModel):
    running: bool
    version: str | None = None
    installed: bool
    download_url: str


class ModelLookup(BaseModel):
    query: str
    exists: bool
    name: str | None = None
    size_bytes: int = 0
    fit: str | None = None  # comfortable | tight | wont_fit | None if size unknown


class ModelPull(BaseModel):
    name: str
