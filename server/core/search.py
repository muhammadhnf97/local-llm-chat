import bm25s
import Stemmer
from models.context import Context

STEMMER = Stemmer.Stemmer("english")

# chat_id -> (max_context_id, retriever, context_ids)
# Rebuilt only when the chat's newest context id changes.
_cache: dict[int, tuple[int, bm25s.BM25, list[int]]] = {}


def _tokenize(text):
    return bm25s.tokenize(text, stopwords="en", stemmer=STEMMER)


async def search_keywords(query: str, chat_id: int, k: int = 15) -> list[int]:
    """BM25 keyword search over this chat's exchanges. Returns context ids."""
    ids_only = await Context.filter(chat__id=chat_id).order_by("id").values_list(
        "id", flat=True
    )
    if not ids_only:
        _cache.pop(chat_id, None)
        return []

    max_id = ids_only[-1]
    cached = _cache.get(chat_id)
    if cached and cached[0] == max_id:
        retriever, ids = cached[1], cached[2]
    else:
        rows = await Context.filter(id__in=ids_only)
        by_id = {r.id: f"Q: {r.question}\nA: {r.answer}" for r in rows}
        corpus = [by_id[i] for i in ids_only]
        ids = list(ids_only)

        retriever = bm25s.BM25()
        retriever.index(_tokenize(corpus))
        _cache[chat_id] = (max_id, retriever, ids)

    results, _ = retriever.retrieve(_tokenize(query), k=min(k, len(ids)))
    return [ids[int(i)] for i in results[0]]
