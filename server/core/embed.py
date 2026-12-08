import ollama


def embed(text: str) -> list[int]:
    response = ollama.embed(
        model='nomic-embed-text',
        input=text,
    )
    return response.embeddings[0]