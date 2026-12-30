from tortoise import fields
from tortoise.models import Model


class WebPage(Model):
    """A page fetched for a user-pasted link — the extracted text exactly
    as the model saw it, kept so follow-up questions can re-receive it
    without re-downloading. Evidence, not memory: never indexed for
    retrieval. The embedding exists only to gate carryover injection —
    recent pages ride free, older ones must be relevant to the query."""

    id = fields.IntField(pk=True)
    context = fields.ForeignKeyField(
        "models.Context", related_name="web_pages"
    )
    url = fields.CharField(max_length=1000)
    title = fields.CharField(max_length=500, null=True)
    text = fields.TextField()
    embedding = fields.JSONField(null=True)
    links = fields.JSONField(null=True)  # the page's nav map — property of the page, not an artifact

    class Meta:
        table = "web_page"
        indexes = [("context_id",)]
