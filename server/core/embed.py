import ollama


def embed(text: str) -> list[float]:
    response = ollama.embed(
        model='nomic-embed-text',
        input=text,
    )
    return response.embeddings[0]


def try_embed(text: str) -> list[float] | None:
    """embed() that degrades instead of raising — memory features
    (RAG, compression) are optional; chat itself is not."""
    try:
        return embed(text)
    except Exception:
        return None