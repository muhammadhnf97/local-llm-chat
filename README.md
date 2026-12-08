# piclabel

Local-first AI chat backend — FastAPI + Tortoise ORM + local LLM inference via Ollama. No cloud APIs: everything runs on your machine.

## Features

- **Chat with persistent memory** — conversations stored in SQLite, resumed across sessions via UUID
- **Rolling summarization** — old exchanges compress into a running summary (watermark-based), keeping context bounded without losing the gist
- **Vector retrieval (RAG)** — every exchange is embedded with `nomic-embed-text` and stored in sqlite-vec; relevant past turns are fetched semantically at query time
- **Traffic dataset** — seed script loads image-label records into the DB

## Stack

| Layer | Tech |
|---|---|
| API | FastAPI |
| ORM | Tortoise ORM 1.x |
| Database | SQLite (`server/database/piclabel.db`) |
| LLM | Ollama — `qwen2.5:7b` (chat) |
| Embeddings | Ollama — `nomic-embed-text` (768-dim) |
| Vector search | sqlite-vec (`vec0` virtual table) |
| Package/env | uv, Python 3.15 |

## Project structure

```
server/
├── main.py               # app init, router registration
├── routers/
│   ├── chat.py           # POST /chat — history, summary compression, RAG retrieval
│   └── traffic.py        # GET /traffic
├── core/
│   ├── llm.py            # async Ollama chat client
│   ├── embed.py          # Ollama embedding client
│   ├── rag.py            # store_exchange / search_exchange (vec0 read+write)
│   └── guard.py          # input guard (stub)
├── models/
│   ├── context.py        # Chat + Context models
│   └── traffic.py        # Traffic model
├── database/
│   └── db.py             # DB paths, Tortoise registration, vec0 table init
├── seed.py               # seeds traffic records from dataset lists
├── image/                # dataset images (gitignored)
└── dataset/              # label lists (gitignored)
```

## Setup

```bash
# prerequisites: Ollama running with models pulled
ollama pull qwen2.5:7b
ollama pull nomic-embed-text

cd server
uv sync
uv run uvicorn main:app --reload --port 8888
```

API docs: http://localhost:8888/docs

## API

### `POST /chat`

```json
{ "query": "how many females were detected?", "chat_id": null }
```

- `chat_id` omitted/null → creates a new chat, returns its UUID
- `chat_id` set → continues that chat

Response:

```json
{ "chat_id": "3d499adb-...", "answer": "..." }
```

### `GET /traffic`

Returns all traffic records.

## How memory works

Each turn sends the LLM a bounded context:

```
system prompt
+ conversation summary   (compressed gist of old exchanges)
+ raw tail               (last exchanges after the watermark, max ~10)
+ retrieved exchanges    (top-3 semantically relevant, via sqlite-vec)
+ new question
```

- **Summarization** triggers when ≥10 unsummarized exchanges accumulate; all but the last 4 compress into `chat.summary`, watermark advances
- **Retrieval** embeds the question, KNN-searches `context_vec`, filters to the current chat, injects top-3 as a system message

## Database

Single SQLite file, two access patterns:

- `chat`, `context`, `traffic` — Tortoise ORM models
- `context_vec` — sqlite-vec virtual table (raw `sqlite3` + extension), stores one 768-dim embedding per Context row (`rowid` = `context.id`)

## Seeding

```bash
cd server
uv run python seed.py
```

Reads `dataset/{train,val,test}_list.txt` and populates `traffic`.
