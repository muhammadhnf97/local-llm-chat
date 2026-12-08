import json

from core.embed import embed
from database.db import VEC_TABLE, vec_conn


def store_exchange(context_id: int, question: str, answer: str):
    vec = embed(f"Q: {question}\nA: {answer}")
    with vec_conn() as conn:
        conn.execute(
            f"INSERT INTO {VEC_TABLE}(rowid, embedding) VALUES (?, ?)",
            (context_id, json.dumps(vec)),
        )
        conn.commit()


def search_exchange(query: str, k: int = 15) -> list[int]:
    vec = embed(query)
    with vec_conn() as conn:
        rows = conn.execute(
            f"SELECT rowid, distance FROM {VEC_TABLE} "
            "WHERE embedding MATCH ? ORDER BY distance LIMIT ?",
            (json.dumps(vec), k),
        ).fetchall()
    return [rowid for rowid, _ in rows]
