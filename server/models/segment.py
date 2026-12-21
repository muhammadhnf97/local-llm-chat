from tortoise import fields
from tortoise.models import Model


class Segment(Model):
    """A contiguous run of exchanges compressed into one topic summary."""

    id = fields.IntField(pk=True)
    chat = fields.ForeignKeyField("models.Chat", related_name="segments")
    start_id = fields.IntField()  # first context.id covered
    end_id = fields.IntField()    # last context.id covered
    summary = fields.TextField()
    created_at = fields.DatetimeField(auto_now_add=True)
    updated_at = fields.DatetimeField(auto_now=True)

    class Meta:
        table = "segment"
        indexes = [("chat_id",)]
