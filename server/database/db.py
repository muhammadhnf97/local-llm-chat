from pathlib import Path

from tortoise.contrib.fastapi import register_tortoise

DB_PATH = Path(__file__).parent / "piclabel.db"
DB_URL = f"sqlite://{DB_PATH}"


def register_db(app):
    register_tortoise(
        app,
        db_url=DB_URL,
        modules={"models": ["models"]},
        generate_schemas=True,
    )
