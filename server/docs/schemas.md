# Schema reference

Pydantic shapes in `schema/` — pure request/response structure, no
logic. For *what endpoints use them* see [api.md](api.md); for *why
the fields exist* see the flow docs.

## schema/chat.py

### ChatRequest — the one write path

```python
query: str                      # the user's message
chat_id: uuid | None            # null = create a new chat
debug: bool = False             # emit memory-assembly debug events
think: bool = False             # thinking mode (model must support it)
model: str | None               # explicit model — lowest precedence
persona_id: int | None          # force persona — only while chat empty
images: list[str] | None        # base64/data-URLs — vision models only
```

Precedence worth memorizing: **persona.model → body.model → default
model**. A persona with an override always wins; the request field is
the middle; the starred default is the floor.

### ChatSummary — list rows

`{chat_id: str, title, tokens, message_count, updated_at}` — uuid as
string; `message_count` counts exchanges, not individual messages.

### Message — history rows

```python
role: str                       # "user" | "assistant"
content: str
id: int | None                  # user messages only — pagination cursor
images: list[str] | None        # user messages only — /images/{id} URLs
persona_name: str | None        # assistant only — who spoke
persona_avatar_url: str | None  # assistant only
```

The asymmetry is deliberate: user and assistant messages carry
different metadata because they play different roles in the UI —
pagination keys on user rows (exchange ids), speaker identity on
assistant rows.

### SegmentInfo — memory ranges in history

`{start_id, end_id, start_idx, end_idx, start_time, summary,
created_at}`. The `*_id` fields are context ids; the `*_idx` fields are
ordinals within the returned page — the UI draws compression markers
from these without needing the full history.

### ChatDetail — full conversation

Everything in ChatSummary plus `messages`, `has_more`, `segments`,
`persona: ChatPersonaInfo | null`.

### ChatUpdate / ChatDeleteResponse

`{title}` and `{chat_id, deleted}` — rename and delete confirmations.

## schema/persona.py

### PersonaOut

`{id, name, prompt, description, model, is_builtin, avatar_url}` —
`avatar_url` is `/personas/{id}/avatar?v={filename}` or null; the
embedded uuid filename cache-busts naturally.

### PersonaCreate / PersonaUpdate

Create requires `name` + `prompt`; everything else optional.
Update is all-optional with **tri-state avatar semantics**:
`None` = keep current, `""` = clear, data-URL = replace. This pattern
exists because HTML forms can't distinguish "unchanged" from "empty"
without it — remember it if you add file-like fields elsewhere.

### ChatPersonaInfo

`{id, name, is_builtin, avatar_url, model}` — the persona as embedded
in a chat detail: enough for the UI to render identity, not the full
prompt (which is none of the chat reader's business).

## schema/llm.py

### ModelInfo

`{name, capabilities: list[str], is_default, enabled}` — capabilities
come from Ollama's `/api/show`; known values: `completion`, `thinking`,
`tools`, `vision`, `image`, `embedding`, `insert`.

### ModelUpdate

`{is_default: bool | None, enabled: bool | None}` — None means
unchanged. Setting `is_default: true` clears it everywhere else first.

### OllamaStatus

`{running, version: str | None, installed, download_url}` — the three
states that matter: not installed → offer installer; installed but not
running → offer instructions; running → whisper-quiet one-liner.

### ModelLookup — registry search/lookup result

```python
query: str
exists: bool
name: str | None
size_bytes: int = 0             # real manifest layer sum; 0 = unknown
fit: str | None                 # comfortable | tight | wont_fit | None
origin: str = "official"        # official | experimental | community
description: str | None         # one-liner — search only, not lookup
```

`description` is only populated by search results (the HTML carries
it); exact-tag lookup goes straight to the registry manifest, which
has no prose — this asymmetry is a documented limitation, not a bug.

### ModelPull

`{name}` — nothing else needed; progress comes back over SSE.

## settings shapes — defined in routers/settings.py

`SettingsOut` / `SettingsUpdate` live next to their endpoint rather
than in schema/ — a small inconsistency of origin, harmless because
settings is a single flat object. If it grows, move it.
