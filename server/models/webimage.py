from tortoise import fields
from tortoise.models import Model


class WebImage(Model):
    """An image discovered on a user-linked web page — never downloaded,
    only the source URL and alt text are kept. Rendered in chat as
    evidence accompanying the exchange that fetched the page."""

    id = fields.IntField(pk=True)
    context = fields.ForeignKeyField(
        "models.Context", related_name="web_images"
    )
    url = fields.CharField(max_length=1000)
    alt = fields.TextField()

    class Meta:
        table = "web_image"
        indexes = [("context_id",)]
