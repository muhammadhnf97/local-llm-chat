import uuid

from tortoise import fields
from tortoise.models import Model


class Chat(Model):
    id = fields.IntField(pk=True)
    uuid = fields.UUIDField(default=uuid.uuid4, unique=True)
    title = fields.CharField(max_length=255)
    summary = fields.TextField(null=True)
    last_summarized_context_id = fields.IntField(null=True)
    tokens = fields.IntField(default=0)
    persona = fields.ForeignKeyField(
        "models.Persona", null=True, related_name="chats"
    )
    created_at = fields.DatetimeField(auto_now_add=True)
    created_by = fields.CharField(max_length=255)
    updated_at = fields.DatetimeField(auto_now=True)
    updated_by = fields.CharField(max_length=255)

    class Meta:
        table = "chat"


class Context(Model):
    id = fields.IntField(pk=True)
    chat = fields.ForeignKeyField(
        "models.Chat", related_name="contexts"
    )
    question = fields.TextField()
    answer = fields.TextField()
    persona = fields.ForeignKeyField(
        "models.Persona", null=True, related_name="contexts"
    )
    tokens = fields.IntField(null=True)
    created_at = fields.DatetimeField(auto_now_add=True)
    created_by = fields.CharField(max_length=255)
    updated_at = fields.DatetimeField(auto_now=True)
    updated_by = fields.CharField(max_length=255)

    class Meta:
        table = "context"
        indexes = [("chat_id",)]
