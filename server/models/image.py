from tortoise import fields
from tortoise.models import Model


class Image(Model):
    id = fields.IntField(pk=True)
    context = fields.ForeignKeyField(
        "models.Context", related_name="images", on_delete=fields.CASCADE
    )
    mime = fields.CharField(max_length=50)
    path = fields.CharField(max_length=500)  # relative to UPLOAD_DIR
    created_at = fields.DatetimeField(auto_now_add=True)
    created_by = fields.CharField(max_length=255)
    updated_by = fields.CharField(max_length=255)

    class Meta:
        table = "image"
        indexes = [("context_id",)]
