from fastapi import APIRouter

from models.traffic import Traffic

router = APIRouter()


@router.get("/traffic")
async def get_traffic():
    check = await Traffic.all()
    if check:
        return check
    return
