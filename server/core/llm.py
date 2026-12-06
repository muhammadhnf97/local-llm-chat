from ollama import AsyncClient

MODEL = "qwen2.5:7b"


async def llm_response(messages: list[dict]) -> str:
    client = AsyncClient()
    response = await client.chat(model=MODEL, messages=messages)
    return response["message"]["content"]
