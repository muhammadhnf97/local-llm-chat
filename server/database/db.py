import sqlite3
from contextlib import contextmanager
from pathlib import Path

import sqlite_vec
from tortoise.contrib.fastapi import register_tortoise

DB_PATH = Path(__file__).parent / "piclabel.db"
DB_URL = f"sqlite://{DB_PATH}"

VEC_TABLE = "context_vec"
VEC_DIM = 768  # nomic-embed-text output size


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.enable_load_extension(True)
    sqlite_vec.load(conn)
    return conn


@contextmanager
def vec_conn():
    conn = _connect()
    try:
        yield conn
    finally:
        conn.close()


def init_vec_table():
    with vec_conn() as conn:
        conn.execute(f"""
            CREATE VIRTUAL TABLE IF NOT EXISTS {VEC_TABLE} USING vec0(
                embedding float[{VEC_DIM}],
                chat_id integer
            )
        """)


def register_db(app):
    register_tortoise(
        app,
        db_url=DB_URL,
        modules={"models": ["models"]},
        generate_schemas=True,
    )
    init_vec_table()
