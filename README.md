# local-llm-chat

Local-first AI chat platform — React frontend + FastAPI backend + local LLM inference via Ollama. No cloud APIs: everything runs on your machine.

## Features

- **Chat with persistent memory** — conversations stored in SQLite, resumed across sessions via UUID
- **Rolling summarization** — old exchanges compress into a running summary (watermark-based), keeping context bounded without losing the gist
- **Hybrid retrieval (RAG)** — exchanges are embedded with `nomic-embed-text` (sqlite-vec) *and* keyword-searched with BM25; relevant past turns are injected at query time
- **Streaming responses** — SSE token streaming from Ollama to the browser, rendered live
- **Token tracking** — real usage counts (`prompt_eval_count + eval_count`) per exchange and per chat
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
| LLM | Ollama — `qwen2.5:7b` (chat) |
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
│   └── utils.py          # maybe_compress (summary watermark logic)
├── models/
│   └── context.py        # Chat + Context models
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
ollama pull qwen2.5:7b
ollama pull nomic-embed-text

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
| `POST` | `/chat/stream` | Same, but SSE token stream (`data: {"token": ...}` events) |
| `GET` | `/chats` | List conversations, most recent first |
| `GET` | `/chat/{uuid}` | Chat detail + full message history |
| `PATCH` | `/chat/{uuid}` | Rename a conversation |
| `DELETE` | `/chat/{uuid}` | Delete conversation, messages, and embeddings |

`POST /chat` body:

```json
{ "query": "what did we discuss earlier?", "chat_id": null }
```

- `chat_id` omitted/null → creates a new chat, returns its UUID
- `chat_id` set → continues that chat

## How memory works

Each turn sends the LLM a bounded context:

```
system prompt
+ conversation summary   (compressed gist of old exchanges)
+ raw tail               (exchanges after watermark, ≤ ~10)
+ retrieved exchanges    (top-10, hybrid vector + BM25)
+ new question
```

- **Summarization** triggers when ≥10 unsummarized exchanges accumulate; all but the last 4 compress into `chat.summary`, watermark advances
- **Vector retrieval** embeds the question, KNN-searches `context_vec` globally, then filters to the current chat
- **BM25 retrieval** keyword-searches this chat's exchanges and merges with vector hits — covers exact terms vectors miss (names, scores, jargon)

## Regenerating the API client

After changing backend endpoints/schemas:

```bash
cd client
pnpm run openapi       # fetches localhost:8888/openapi.json → src/client/
```

## Database

Single SQLite file, two access patterns:

- `chat`, `context` — Tortoise ORM models
- `context_vec` — sqlite-vec virtual table (raw `sqlite3` + extension), stores one 768-dim embedding per Context row (`rowid` = `context.id`)
