from fastapi import APIRouter

from models.traffic import Traffic

router = APIRouter(tags=["traffic"])


@router.get("/traffic")
async def get_traffic():
    """List all traffic records."""
    check = await Traffic.all()
    if check:
        return check
    return
