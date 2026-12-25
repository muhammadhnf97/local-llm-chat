import json

from core.embed import try_embed
from database.db import VEC_TABLE, vec_conn


def store_exchange(context_id: int, chat_id: int, question: str, answer: str):
    vec = try_embed(f"Q: {question}\nA: {answer[:300]}")
    if vec is None:
        return  # embedding unavailable — exchange stays out of the index
    with vec_conn() as conn:
        conn.execute(
            f"INSERT INTO {VEC_TABLE}(rowid, embedding, chat_id) VALUES (?, ?, ?)",
            (context_id, json.dumps(vec), chat_id),
        )
        conn.commit()


MIN_VEC_SIM = 0.45  # min cosine similarity for a vec hit (unit-norm embeddings)
_VEC_POOL = 45      # over-fetch candidates before applying the floor


def search_exchange(vec: list[float], chat_id: int, k: int = 15) -> list[int]:
    """KNN search filtered by cosine similarity; may return fewer than k (or none)."""
    with vec_conn() as conn:
        rows = conn.execute(
            f"SELECT rowid, distance FROM {VEC_TABLE} "
            "WHERE chat_id = ? AND embedding MATCH ? "
            "ORDER BY distance LIMIT ?",
            (chat_id, json.dumps(vec), _VEC_POOL),
        ).fetchall()
    hits = []
    for rowid, dist in rows:
        # unit-norm vectors: L2 distance d -> cosine sim = 1 - d^2/2
        if 1 - dist * dist / 2 >= MIN_VEC_SIM:
            hits.append(rowid)
        if len(hits) >= k:
            break
    return hits


def delete_exchanges(context_ids: list[int]):
    if not context_ids:
        return
    placeholders = ",".join("?" for _ in context_ids)
    with vec_conn() as conn:
        conn.execute(
            f"DELETE FROM {VEC_TABLE} WHERE rowid IN ({placeholders})",
            context_ids,
        )
        conn.commit()
