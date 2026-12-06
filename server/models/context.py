from tortoise import fields
from tortoise.models import Model


class Conversation(Model):
    id = fields.IntField(pk=True)
    title = fields.CharField(max_length=255)
    summary = fields.TextField(null=True)
    last_summarized_context_id = fields.IntField(null=True)
    created_at = fields.DatetimeField(auto_now_add=True)
    created_by = fields.CharField(max_length=255)
    updated_at = fields.DatetimeField(auto_now=True)
    updated_by = fields.CharField(max_length=255)

    class Meta:
        table = "conversation"


class Context(Model):
    id = fields.IntField(pk=True)
    conversation = fields.ForeignKeyField(
        "models.Conversation", related_name="contexts"
    )
    question = fields.TextField()
    answer = fields.TextField()
    tokens = fields.IntField(null=True)
    created_at = fields.DatetimeField(auto_now_add=True)
    created_by = fields.CharField(max_length=255)
    updated_at = fields.DatetimeField(auto_now=True)
    updated_by = fields.CharField(max_length=255)

    class Meta:
        table = "context"
