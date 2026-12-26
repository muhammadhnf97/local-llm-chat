import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))


import pytest
from tortoise import Tortoise


@pytest.fixture()
async def db():
    await Tortoise.init(
        db_url="sqlite://:memory:", modules={"models": ["models"]}
    )
    await Tortoise.generate_schemas()
    yield
    await Tortoise.close_connections()
