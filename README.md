# local-llm-chat

Local-first AI chat platform — React frontend + FastAPI backend + local LLM inference via Ollama. No cloud APIs: everything runs on your machine.

## Features

- **Chat with persistent memory** — conversations stored in SQLite, resumed across sessions via UUID
- **Per-topic memory** — old exchanges compress into per-topic `Segment` summaries with semantic boundary detection (topic shifts split segments), injected only when relevant to the query
- **Hybrid retrieval (RAG)** — exchanges embedded with `nomic-embed-text` (sqlite-vec) *and* keyword-searched with BM25, with similarity score floors; meta-questions are never indexed
- **Debug mode** — opt-in panel showing exactly what is sent to the LLM: gated sections, similarity scores, and real token counts
- **Streaming responses** — SSE token streaming from Ollama to the browser, rendered live
- **Thinking mode** — opt-in reasoning stream for thinking-capable models, shown as a collapsible block
- **Multi-model support** — models synced from Ollama into SQLite with capability detection (thinking/vision/tools); per-model prompts stack on top of the global system prompt; per-request model selection
- **Image attachments** — upload or drag-and-drop images for vision-capable models; client-side 1MB resize, stored as files in `server/uploads/`, re-injected into context when the query references them
- **Token tracking** — real usage counts (`prompt_eval_count`, `eval_count`) per exchange and per chat
- **Chat management** — list, rename, delete conversations; full history per chat
- **Typed API contract** — OpenAPI spec → TypeScript client generated via `@hey-api/openapi-ts`

## Stack

| Layer | Tech |
|---|---|
| Frontend | React 19, TypeScript, Tailwind CSS 4, Vite, react-router, lucide-react |
| API client | `@hey-api/openapi-ts` (generated from `/openapi.json`) |
| API | FastAPI |
| ORM | Tortoise ORM 1.x |
| Database | SQLite (`server/database/piclabel.db`) |
| LLM | Ollama — any pulled model (qwen3.5, dolphin3, roleplay fine-tunes…) |
| Vision | Ollama `images` field — capability-gated per model |
| Embeddings | Ollama — `nomic-embed-text` (768-dim) |
| Vector search | sqlite-vec (`vec0` virtual table) + BM25 (bm25s) |
| Streaming | Server-Sent Events (`text/event-stream`) |
| Package/env | uv (Python 3.15), pnpm |

## Project structure

```
server/
├── main.py               # app init, router registration, OpenAPI metadata
├── routers/
│   └── chat.py           # /chat, /chat/stream, /chats, /chat/{uuid} CRUD
├── core/
│   ├── llm.py            # Ollama chat client (buffered + streaming)
│   ├── embed.py          # Ollama embedding client
│   ├── rag.py            # store/search/delete exchanges (vec0)
│   ├── search.py         # BM25 keyword search
│   └── utils.py          # maybe_compress (semantic boundaries), gates, INDEX_SKIP_RE
├── models/
│   ├── context.py        # Chat + Context models
│   └── segment.py        # Segment model (per-topic compressed summaries)
├── schema/
│   └── chat.py           # Pydantic request/response models
└── database/
    └── db.py             # DB paths, Tortoise registration, vec0 init

client/
├── src/
│   ├── App.tsx           # router + layout (sidebar + chat pane)
│   ├── components/Sidebar.tsx   # chat list, rename/delete menu
│   ├── pages/ChatPage.tsx       # messages, SSE streaming, input
│   └── client/           # generated hey-api SDK (do not edit)
└── openapi-ts.config.ts  # spec → client codegen config
```

## Setup

```bash
# prerequisites: Ollama running with models pulled
ollama pull qwen3.5:4b-mlx   # chat model — pick any you like in the app
ollama pull nomic-embed-text # embeddings (required)

# backend
cd server
uv sync
uv run uvicorn main:app --reload --port 8888

# frontend (second terminal)
cd client
pnpm install
pnpm dev          # http://localhost:5173 (proxies /api → :8888)
```

API docs: http://localhost:8888/docs

## API

| Method | Path | Description |
|---|---|---|
| `POST` | `/chat` | Send message, get full answer (non-streaming) |
| `POST` | `/chat/stream` | Same, but SSE token stream (`data: {"token": ...}` events; `debug: true` adds prompt-structure + token-usage events) |
| `GET` | `/chats` | List conversations, most recent first |
| `GET` | `/chat/{uuid}` | Chat detail + full message history |
| `PATCH` | `/chat/{uuid}` | Rename a conversation |
| `DELETE` | `/chat/{uuid}` | Delete conversation, messages, and embeddings |

`POST /chat` body:

```json
{ "query": "what did we discuss earlier?", "chat_id": null, "debug": false }
```

- `chat_id` omitted/null → creates a new chat, returns its UUID
- `chat_id` set → continues that chat
- `debug: true` → stream includes the assembled prompt sections and token usage (used by the in-app debug panel)

## How memory works

Each turn sends the LLM a bounded, curated context:

```
system prompt
+ segment summaries    (one per topic; gated per segment:
                        cosine sim ≥ 0.5 vs query, or all for
                        orientation questions)
+ raw tail             (exchanges after watermark, ≤1200 chars each)
+ retrieved exchanges  (top-6, hybrid vector + BM25, ≤800 chars each)
+ new question
```

- **Compression** triggers when ≥10 unsummarized exchanges accumulate; all but the last 4 are split at semantic topic boundaries (consecutive-question embedding similarity < 0.4) and each topic chunk becomes a `Segment` with its own summary — no summary chaining, so no drift accumulation
- **Summary gate** — each segment is only injected when the query embedding is similar enough (≥0.5 cosine) or the query is about the conversation itself; prevents stale topics polluting unrelated prompts
- **Vector retrieval** embeds `Q + answer[:300]`, KNN-searches `context_vec` filtered by `chat_id`, and keeps only hits with cosine sim ≥ 0.45 (zero hits allowed)
- **BM25 retrieval** keyword-searches this chat's exchanges, keeps hits ≥ 30% of the top score, and merges with vector hits — covers exact terms vectors miss (names, scores, jargon)
- **Index exclusions** — meta/orientation questions ("remember…", "what did we…") are never embedded or keyword-indexed
- **Dedup** — retrieved hits are restricted to `id ≤ watermark`, so rows already in the raw tail can't appear twice

## Regenerating the API client

After changing backend endpoints/schemas:

```bash
cd client
pnpm run openapi       # fetches localhost:8888/openapi.json → src/client/
```

## Database

Single SQLite file, two access patterns:

- `chat`, `context`, `segment` — Tortoise ORM models
- `context_vec` — sqlite-vec virtual table (raw `sqlite3` + extension), stores one 768-dim embedding per Context row (`rowid` = `context.id`)
