# local-llm-chat

Local-first AI chat with **auditable memory** — React + FastAPI + Ollama.
No cloud APIs, no accounts, no data leaving your machine: the models,
the memory, and the embeddings all live in one SQLite file and one
Ollama instance.

The product bet: most chat apps make memory opaque. This one shows you
**exactly what the model was told** — every compressed summary, every
retrieved exchange, every injection decision, with the similarity
scores that caused it.

## Features

**Conversation**
- **Streaming chat** — SSE token streaming, stop button, thinking-mode
  stream for capable models
- **Personas** — named voices with their own system prompts, avatars,
  and optional model overrides; one per chat, locked once the
  conversation starts (memory attribution depends on it)
- **Auto-titles** — first exchange gets summarized into a proper chat
  title in the background; manual renames are never clobbered
- **Image attachments** — drag-and-drop for vision-capable models;
  signature-validated, stored as files, re-injected when later queries
  reference them
- **Debug mode** — opt-in panel rendering the exact memory assembly:
  which segments injected and why, retrieval hits, token counts

**Memory** (the hard part — see `server/docs/memory-system.md`)
- **Per-topic compression** — old exchanges compress into segment
  summaries split at *semantic* topic boundaries; no summary chaining,
  so drift never accumulates
- **Hybrid retrieval** — vector search (nomic-embed-text + sqlite-vec)
  merged with BM25 keywords, covering both paraphrase and exact terms
- **Selective injection** — summaries gated by query similarity,
  retrieval restricted to compressed history, meta-questions never
  indexed
- **Graceful degradation** — no embedding model means no retrieval,
  not no chat; memory features fail soft, conversation never does

**Web access** (see `server/docs/web-access.md`)
- **Page understanding** — paste a URL: fetched, prose-extracted, capped,
  injected. Fetch failures reach the model *as failures* — an uninformed
  model hallucinates, an informed one says so
- **The fetch loop** — pages carry a digest of their own links, and the
  model gets a bounded `fetch_page` tool: max 3 iterations, 4 pages per
  message, never the same URL twice, final pass forced tool-less. Ask
  "check the careers" about a company site and it navigates there itself
  — on a local 4B model, every hop visible in the UI
- **Evidence images** — content images carrying alt text *or* figcaptions
  render as captioned chips under the answer; ads don't use semantic
  HTML, so the noise stays out
- **Carryover** — fetched pages persist across follow-ups: recent ones
  ride free, older ones gated by measured cosine similarity (0.40 —
  calibrated on real conversations, documented in the manual); re-pasting
  the URL is the manual refresh

**Model management** (see `server/docs/model-management.md`)
- **Registry search & install** — search the whole Ollama registry
  (official, experimental, community) with real download sizes and
  one-line descriptions, install with streaming progress, uninstall
  with a click
- **Fit verdicts** — every model graded against your machine's RAM
  before you download gigabytes: comfortable / tight / won't fit
- **Capability detection** — vision/thinking/tools synced per model;
  images are gated on what the model can actually see
- **Default promotion** — delete the default model and the next
  enabled one takes over; the system never sits broken

## Stack

| Layer | Tech |
|---|---|
| Frontend | React 19, TypeScript, Tailwind CSS 4, Vite, react-router, lucide-react |
| API client | `@hey-api/openapi-ts` (generated from `/openapi.json`) |
| API | FastAPI + SSE (`text/event-stream`) |
| ORM | Tortoise ORM 1.x |
| Database | SQLite (`server/database/piclabel.db`) |
| LLM | Ollama — any pulled model |
| Embeddings | Ollama `nomic-embed-text` (768-dim) |
| Vector search | sqlite-vec (`vec0`) + BM25 (`bm25s`) |
| Package/env | uv (Python), pnpm (Node) |

## Project structure

```
server/                   # FastAPI backend — see server/docs/ for the full manual
├── main.py               # app init, router registration
├── routers/              # thin transport shells — no domain logic
│   ├── chat.py           # /chat/stream, /chats, /chat/{uuid}, /images/{id}
│   ├── models.py         # /models*, /ollama/status — inventory + registry
│   ├── personas.py       # /personas CRUD + avatars
│   └── settings.py       # /settings preferences
├── core/                 # domain logic — no HTTP
│   ├── prompting.py      # memory read-path: build_messages assembly
│   ├── utils.py          # compression write-path: semantic segments
│   ├── registry.py       # ollama registry discovery (search/lookup/fit)
│   ├── personas.py       # persona domain helpers
│   ├── rag.py            # vector index (sqlite-vec)
│   ├── search.py         # BM25 keyword index
│   ├── images.py         # upload validation + storage
│   ├── llm.py            # ollama chat transport (streaming, tools)
│   ├── webfetch.py       # page fetch/extraction — prose, captions, links
│   └── embed.py          # nomic-embed-text client
├── models/               # Tortoise ORM: chat, context, segment,
│                         # persona, llm_model, image, setting,
│                         # web_page, web_image
├── schema/               # pydantic request/response shapes
├── database/             # paths, Tortoise registration, vec0 init
├── tests/                # pytest — 52 tests, in-memory, LLM mocked
└── docs/                 # the backend manual — read this first

client/                   # React frontend
├── src/
│   ├── pages/ChatPage.tsx       # conversation orchestration
│   ├── components/              # Composer, Sidebar, SettingsModal,
│   │                            # ModelsTab, PersonaLibrary, DebugPanel…
│   ├── lib/                     # sse reader, hooks, model caps, helpers
│   └── client/                  # generated hey-api SDK (do not edit)
└── openapi-ts.config.ts         # spec → client codegen

docs/                     # big cross-cutting design docs (compression
                          # rationale, topic management, postmortems)
```

## Setup

```bash
# prerequisites: Ollama installed and running
ollama pull qwen3.5:4b-mlx   # any chat model — or install one in the app's settings
ollama pull nomic-embed-text # embeddings — optional but needed for retrieval memory

# backend
cd server
uv sync
uv run uvicorn main:app --reload --port 8888

# frontend (second terminal)
cd client
pnpm install
pnpm dev          # http://localhost:5173 (proxies /api → :8888)
```

Everything after that is self-serve: models can be searched, installed,
and managed from the settings modal inside the app.

## Documentation

This README is the map; the manuals are the territory:

- **`server/docs/`** — the backend manual: architecture and layer rules,
  full API reference, database schema, and narrative flows for chat,
  memory, model management, personas, and images. Start with
  `server/docs/README.md`.
- **`docs/`** — big cross-cutting design documents: compression
  rationale, topic-management lessons, the image-generation postmortem,
  install-flow notes.

Both are maintained under a simple contract: change behavior, update
the doc in the same commit.

## Regenerating the API client

After changing backend endpoints or schemas:

```bash
cd client
pnpm run openapi    # fetches localhost:8888/openapi.json → src/client/
```

## Testing

```bash
cd server
uv run pytest       # 52 tests — memory pipeline, personas, stream
                    # endpoint end-to-end incl. the tool loop, model lifecycle
```
