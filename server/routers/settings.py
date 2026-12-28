from fastapi import APIRouter
from pydantic import BaseModel

from models.setting import get_setting, set_setting

router = APIRouter(tags=["settings"])


class SettingsOut(BaseModel):
    auto_title: bool


class SettingsUpdate(BaseModel):
    auto_title: bool | None = None


@router.get("/settings", response_model=SettingsOut)
async def read_settings():
    return SettingsOut(
        auto_title=(await get_setting("auto_title")) == "true"
    )


@router.patch("/settings", response_model=SettingsOut)
async def update_settings(body: SettingsUpdate):
    if body.auto_title is not None:
        await set_setting("auto_title", "true" if body.auto_title else "false")
    return SettingsOut(
        auto_title=(await get_setting("auto_title")) == "true"
    )
