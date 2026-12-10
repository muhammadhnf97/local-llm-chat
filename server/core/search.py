import bm25s
import Stemmer
from models.context import Context

STEMMER = Stemmer.Stemmer("english")


def _tokenize(text):
    return bm25s.tokenize(text, stopwords="en", stemmer=STEMMER)


async def search_keywords(query: str, chat_id: int, k: int = 15) -> list[int]:
    """BM25 keyword search over this chat's exchanges. Returns context ids."""
    rows = await Context.filter(chat__id=chat_id).order_by("id")
    if not rows:
        return []

    corpus = [f"Q: {r.question}\nA: {r.answer}" for r in rows]
    ids = [r.id for r in rows]

    retriever = bm25s.BM25()
    retriever.index(_tokenize(corpus))

    results, _ = retriever.retrieve(_tokenize(query), k=min(k, len(rows)))
    return [ids[int(i)] for i in results[0]]
