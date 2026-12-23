from tortoise import fields
from tortoise.models import Model


class LLMModel(Model):
    """An Ollama model available for chat, synced from the local server."""

    id = fields.IntField(pk=True)
    name = fields.CharField(max_length=255, unique=True)
    capabilities = fields.JSONField(default=list)  # e.g. ["completion","thinking","tools","vision"]
    prompt = fields.TextField(null=True)  # per-model system prompt override
    is_default = fields.BooleanField(default=False)
    enabled = fields.BooleanField(default=True)
    created_at = fields.DatetimeField(auto_now_add=True)
    updated_at = fields.DatetimeField(auto_now=True)

    class Meta:
        table = "llm_model"


async def default_model() -> "LLMModel | None":
    models = await LLMModel.filter(enabled=True).order_by(
        "-is_default", "name"
    )
    return next(
        (m for m in models if "completion" in (m.capabilities or [])),
        None,
    )
