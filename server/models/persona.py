from tortoise import fields
from tortoise.models import Model


class Persona(Model):
    """A chat participant: owns its system prompt, routing description,
    and optional model override."""

    id = fields.IntField(pk=True)
    name = fields.CharField(max_length=255, unique=True)
    prompt = fields.TextField()  # system prompt for this persona
    description = fields.TextField(
        null=True
    )  # short blurb used by the auto-router
    model = fields.CharField(
        max_length=255, null=True
    )  # model override; null -> global default
    avatar = fields.CharField(
        max_length=255, null=True
    )  # filename in uploads/; null -> initial-letter avatar
    is_builtin = fields.BooleanField(default=False)
    created_at = fields.DatetimeField(auto_now_add=True)
    created_by = fields.CharField(max_length=255)
    updated_at = fields.DatetimeField(auto_now=True)
    updated_by = fields.CharField(max_length=255)

    class Meta:
        table = "persona"
