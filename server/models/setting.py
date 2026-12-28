from tortoise import fields
from tortoise.models import Model


class Setting(Model):
    """Persistent user preferences — token optimization and other tunables."""

    key = fields.CharField(max_length=64, pk=True)
    value = fields.TextField()

    class Meta:
        table = "setting"


# registry of known settings and their defaults — the Optimization tab
# reads this shape, so adding a preference is one entry plus a consumer
DEFAULTS: dict[str, str] = {
    "auto_title": "true",
}


async def get_setting(key: str) -> str:
    row = await Setting.get_or_none(key=key)
    if row is not None:
        return row.value
    return DEFAULTS.get(key, "")


async def set_setting(key: str, value: str) -> None:
    await Setting.update_or_create(key=key, defaults={"value": value})
