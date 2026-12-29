# API reference

Every endpoint, organized by router. Base URL when running locally:
`http://localhost:8888`. Interactive docs at `/docs` (FastAPI default).

Conventions:

- Errors are FastAPI `HTTPException` → `{"detail": "..."}` with the
  status codes listed below.
- Chat identity is by **uuid** in the API; integer ids are internal.
- Two endpoints stream **SSE** (`text/event-stream`); their event
  shapes are documented inline.

## chat — routers/chat.py

### `POST /chat/stream`

The heart of the system. Full narrative in [chat-flow.md](chat-flow.md).

Request (`ChatRequest`):

| field | type | default | meaning |
|---|---|---|---|
| `query` | str | required | the user's message |
| `chat_id` | uuid \| null | null | existing chat; null creates one |
| `debug` | bool | false | emit debug events (memory injection detail) |
| `think` | bool | false | enable model thinking mode |
| `model` | str \| null | null | explicit model; lowest precedence |
| `persona_id` | int \| null | null | force persona — only honored while chat is empty |
| `images` | list[str] \| null | null | base64 or data-URLs, png/jpg/gif/webp ≤ 1 MB each decoded |

Errors: `404` chat not found · `400` invalid images.

SSE event sequence (each `data:` is one JSON object):

1. `{persona, persona_avatar}` — always first
2. `{debug}` — only when `debug: true`; memory assembly detail
3. `{token}` / `{thinking}` — repeated, as generated
4. `{debug_usage: {prompt, completion, total}}` — only when `debug: true`
5. `{chat_id, persona, persona_avatar, done: true}` — always last

Side effects after streaming: persist exchange (+ images), index for
retrieval, then background tasks: auto-title (first exchange, if
enabled in settings) and compression.

### `GET /chats` → `list[ChatSummary]`

All conversations, most recently updated first. `ChatSummary`:
`{chat_id, title, tokens, message_count, updated_at}`.

### `GET /chat/{chat_uuid}` → `ChatDetail`

Message history, newest-last, paginated **upwards**:

| param | default | meaning |
|---|---|---|
| `before_id` | — | exclusive cursor: pass the oldest exchange id you hold |
| `limit` | 100 | page size (server fetches limit+1 to compute `has_more`) |

Messages alternate user/assistant; user messages carry `id` (the
pagination cursor) and `images` (list of `/images/{id}` URLs);
assistant messages carry `persona_name` / `persona_avatar_url`.
Also returns `segments` (compressed memory ranges, ordinals relative
to the page), `persona` (the chat's locked persona), `has_more`.

Errors: `404` chat not found.

Side effect: legacy chats without a persona adopt the builtin default
on read — self-healing migration.

### `PATCH /chat/{chat_uuid}` → `ChatSummary`

Rename. Body `ChatUpdate`: `{title}`. Errors: `404`.

### `DELETE /chat/{chat_uuid}` → `ChatDeleteResponse`

Deletes the chat and everything attached, in order: vector index rows
→ image files from disk → image rows → context rows → the chat itself.
Errors: `404`.

### `GET /images/{image_id}`

Serves a stored upload with its original mime type. Filenames carry a
random uuid component — unguessable, no auth needed. Errors: `404`.

## models — routers/models.py

Ollama lifecycle: discovery, install, uninstall, inventory.

### `GET /ollama/status` → `OllamaStatus`

`{running, version, installed, download_url}`. `running` = answered
`/api/version` within 1.5 s; `installed` = binary on PATH or
Ollama.app present (macOS). Drives the settings banner.

### `GET /models` → `list[ModelInfo]`

Stored models filtered by capability: `?cap=completion` (default, chat
models) or `cap=image`. Syncs from Ollama **only when the table is
empty** — inventory changes rarely; manual sync covers the rest.
`ModelInfo`: `{name, capabilities, is_default, enabled}`.

### `POST /models/sync` → `list[ModelInfo]`

Force re-scan: `ollama list` + `/api/show` per model for capabilities,
upserted into `llm_model`. Never deletes rows for manually-removed
models — see known limitation in
[model-management.md](model-management.md). Errors: `502` Ollama
unreachable.

### `PATCH /models/{name}` → `ModelInfo`

Body `ModelUpdate` — both optional:

- `is_default: true` → clears the flag on all others first (two queries — not transactional, but the window is theoretical in a single-user local app)
- `enabled` → hides/shows in pickers; disabled models keep all data

### `DELETE /models/{name}` → 204

Uninstalls: `DELETE /api/delete` on Ollama, then removes the DB row.
Tolerates the weights already being gone (cleans the row anyway —
self-healing). **If the default is deleted, the first enabled model is
auto-promoted** — the system never sits in a no-default state.
Errors: `502` Ollama unreachable or delete failed.

### `GET /models/search` → `list[ModelLookup]`

Substring search over the whole Ollama registry — official,
experimental (`x/`), and community namespaces. `q` (min 2 chars),
`limit` (default 10). Results fit-sorted: comfortable → tight →
wont_fit → unknown. No official search API exists; this scrapes
ollama.com/search and degrades to `[]` if the site redesigns.
Errors: `502` ollama.com unreachable.

### `GET /models/lookup` → `ModelLookup`

Exact `name[:tag]` existence check via the docker-registry manifest
API — the same protocol `ollama pull` uses, so it is never wrong about
availability. `exists: false` for misses (not an error).
Errors: `502` registry unreachable.

### `POST /models/pull` — SSE

Body `ModelPull`: `{name}`. Relays Ollama's pull progress as SSE:
`{status, digest, total, completed}` per layer, then `{status: "done"}`
after auto-registering the model in the DB (no manual sync needed).
Errors arrive in-band as `{error}`. Client disconnect cancels the
download.

## personas — routers/personas.py

### `GET /personas` → `list[PersonaOut]`

All personas, builtins first then alphabetical. Seeds the builtin
Assistant on first call. `PersonaOut`:
`{id, name, prompt, description, model, is_builtin, avatar_url}`.

### `POST /personas` → `PersonaOut`

Body `PersonaCreate`: `{name, prompt, description?, model?, avatar?}`.
`avatar` is a data-URL, validated server-side (sniffed signatures,
1 MB cap). Errors: `409` name taken.

### `PATCH /personas/{persona_id}` → `PersonaOut`

Partial update; all fields optional. `avatar` semantics:
`None` = keep, `""` = clear, data-URL = replace (old file deleted).
Errors: `404` · `409` name taken · `400` invalid avatar.

### `DELETE /personas/{persona_id}` → `{id, deleted}`

Nulls the persona reference on all chats and context rows first —
history keeps its speaker names via denormalized lookup, but nothing
dangles. Errors: `404` · `400` builtin cannot be deleted.

### `GET /personas/{persona_id}/avatar`

Serves the avatar file. The URL carries `?v=<filename>` where the
filename embeds a per-upload uuid — natural cache-busting.
Errors: `404`.

## settings — routers/settings.py

### `GET /settings` → `{auto_title: bool}`

Reads the `setting` table with defaults from `DEFAULTS` in
`models/setting.py`. Adding a new preference = one DEFAULTS entry +
one field here + a consumer.

### `PATCH /settings` → `{auto_title: bool}`

Body: `{auto_title: bool | null}`. Null fields are left unchanged.
Returns the full current state.

## root — main.py

### `GET /` → `{"Hello": "World"}`

Liveness probe, nothing more.
