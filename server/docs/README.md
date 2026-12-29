# PicLabel backend — documentation

Local-first LLM chat backend. FastAPI + Tortoise ORM (SQLite) + Ollama.
Everything runs on the user's machine; the only network calls are to
localhost:11434 (Ollama) and, for model discovery, ollama.com /
registry.ollama.ai.

## Reading order

If you are new here (human or agent), read in this order:

1. **This file** — architecture, layer rules, invariants
2. [chat-flow.md](chat-flow.md) — the central pipeline; everything else exists to serve it
3. [memory-system.md](memory-system.md) — the hardest part of the system: compression, retrieval, injection
4. Reference docs as needed: [api.md](api.md) · [database.md](database.md) · [schemas.md](schemas.md)
5. Domain docs: [model-management.md](model-management.md) · [personas.md](personas.md) · [images.md](images.md) · [web-access.md](web-access.md)

Bigger cross-cutting design documents (segment compression rationale,
topic management lessons, the image-generation postmortem) live in the
top-level `docs/` directory — this folder is the backend's own manual.

## Architecture

```mermaid
flowchart TD
    subgraph HTTP["routers/ — transport only"]
        RC[chat.py]
        RM[models.py]
        RP[personas.py]
        RS[settings.py]
    end
    subgraph CORE["core/ — domain logic, no HTTP"]
        CP[prompting.py<br/>memory read-path]
        CU[utils.py<br/>compression write-path]
        CR[registry.py<br/>ollama registry discovery]
        CPE[personas.py<br/>persona domain helpers]
        CRA[rag.py<br/>vector index]
        CS[search.py<br/>BM25 keyword index]
        CI[images.py<br/>upload validation/storage]
        CL[llm.py<br/>ollama chat transport]
        CE[embed.py<br/>nomic-embed-text]
    end
    subgraph DATA["models/ + database/"]
        ORM[Tortoise models<br/>chat · context · segment · persona<br/>llm_model · image · setting]
        VEC[(context_vec<br/>sqlite-vec virtual table)]
        DB[(piclabel.db<br/>SQLite)]
    end
    HTTP --> CORE --> DATA
    OLL[Ollama<br/>localhost:11434]
    CORE --> OLL
```

## Layer rules — the load-bearing invariants

These rules are what keep the codebase refactor-safe. Violating them is
how the 2026-12 regression happened (see chat-flow.md § scar tissue).

1. **Routers are thin.** A router translates HTTP ↔ domain calls. If a
   function in `routers/` contains logic that does not mention request
   or response shapes, it belongs in `core/`.
2. **Routers never import routers.** Shared domain logic lives in
   `core/`. (Before the refactor, `routers/chat.py` imported persona
   helpers from `routers/personas.py` — fixed; do not reintroduce.)
3. **core/ never imports schema/ or routers/.** Domain logic speaks in
   its own types (`RegistryHit`, plain dicts, ORM models). Endpoints
   translate into API schema at the boundary.
4. **schema/ is pure shape.** Pydantic models, no logic.
5. **Everything degrades except chat itself.** Memory features (RAG,
   compression, embeddings) are optional — `try_embed` returns `None`
   and callers proceed without them. A user with no embedding model
   still gets working chat, just without retrieval.

## The system in one paragraph

A chat message enters at `POST /chat/stream`. The server resolves the
chat (creating it if new), resolves the persona (locked once the chat
has messages), picks the model (persona override → request → default),
then assembles the prompt in `core/prompting.build_messages`: global
system rules, persona identity anchor, relevant compressed segment
summaries, the raw recent tail, retrieved older exchanges (vector +
BM25 hybrid), and finally the user's query with any images. Tokens
stream back over SSE as they generate. After the stream completes, the
exchange is persisted, indexed for retrieval, and two background tasks
fire: auto-title generation (first exchange only) and compression of
old exchanges into segment summaries. That loop — inject, stream,
persist, compress — is the entire heartbeat of the system.

## Verification

```bash
uv run pytest        # 35 tests, in-memory SQLite, LLM/embedder mocked
uv run uvicorn main:app --reload --port 8888
```

There is no linter config; correctness is enforced by tests and by the
layer rules above. The stream endpoint test in `tests/test_stream.py`
exists because endpoint code once broke in ways function-level tests
could not see — when you touch `routers/chat.py`, that test is the net.

## Maintenance contract

These docs are a hybrid of narrative (rot-resistant) and reference
(rot-prone). Rules:

- **When you add/move/remove an endpoint** → update `api.md` in the
  same commit.
- **When you add a model field or table** → update `database.md`.
- **When you change a flow** (what happens, in what order) → update the
  relevant flow doc. Narrative docs describe *why*; if the why changes,
  the doc must change.
- **Never document line numbers.** They rot instantly. Reference
  functions and files by name.
- If a doc and the code disagree, **the code is right** — fix the doc
  immediately, and treat the disagreement as a bug report against your
  own memory of the system.
