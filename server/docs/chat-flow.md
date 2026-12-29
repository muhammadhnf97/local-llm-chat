# Chat flow — the streaming pipeline

The central task of the backend. Everything else — memory, personas,
model management — exists to serve this pipeline. The big-picture
narrative with design rationale lives in the top-level
`docs/chat-stream-flow.md`; this document is the backend-implementation
view: what executes, in what order, with what failure modes.

## Sequence

```mermaid
sequenceDiagram
    participant C as client
    participant E as POST /chat/stream
    participant P as core/prompting
    participant O as Ollama
    participant DB as SQLite
    participant BG as background tasks

    C->>E: query + chat_id? + images? + flags
    E->>DB: resolve_chat — get by uuid or CREATE
    E->>DB: route_persona — forced? assigned? default?
    E->>E: model = persona.model → body.model → default
    E->>E: resolve_request — vision gate on images
    E->>P: build_messages(chat, query, persona_prompt, images)
    P-->>E: messages + debug dict
    E-->>C: SSE {persona, persona_avatar}
    opt debug requested
        E-->>C: SSE {debug}
    end
    loop token generation
        O-->>E: chunk
        E-->>C: SSE {token} / {thinking}
    end
    E->>DB: save_exchange — context row + images + token count
    E->>DB: index exchange (vec store, best-effort)
    opt first exchange AND auto_title on
        E->>BG: maybe_generate_title
    end
    E->>BG: maybe_compress(chat)
    opt debug requested
        E-->>C: SSE {debug_usage}
    end
    E-->>C: SSE {done: true, chat_id, ...}
```

## Stage by stage

### 1. resolve_chat — identity

`chat_id` present → look up by uuid, 404 if missing. Absent → create
with `title = query[:50]` (a placeholder the auto-title rewrites) and
the default persona pre-assigned. The pre-assignment matters: it means
even untouched new chats have a persona_id, simplifying downstream
logic.

### 2. route_persona — the lock

Three sources, in order:

1. **forced** (`persona_id` in the request) — honored **only while the
   chat is empty**; persists as the chat's persona
2. **assigned** (`chat.persona_id`) — the normal path
3. **default** — builtin Assistant fallback

The locking rule is load-bearing: personas are immutable once messages
exist, because a foreign voice in the raw tail is indistinguishable
from the model's own voice — memory attribution would silently
corrupt. This is a product decision disguised as a technical one.

### 3. Model selection — precedence

`persona.model` → `body.model` → `default_model_name()` → hardcoded
fallback (`qwen3.5:4b-mlx` in core/llm.py). The chain never fails —
worst case it names a model Ollama doesn't have, and Ollama's own
error reaches the stream.

### 4. resolve_request — the vision gate

Images are decoded strictly (signature sniffing, 1 MB cap) and
**only if the model has vision capability** — or when the model is
unknown to the DB (benefit of the doubt, since unknown means unsynced,
not incapable). A non-vision model silently drops images rather than
erroring: the chat must go on. Invalid image bytes are the opposite —
a hard 400, because that's a client bug worth surfacing.

### 5. build_messages — memory assembly

The read-path of memory, documented fully in
[memory-system.md](memory-system.md). Returns `(messages, debug)` —
the debug dict mirrors the injection decisions exactly, because the
product bet is *auditable memory*: the user can always see what the
model was told.

### 6. Streaming

`core/llm.llm_stream` yields three chunk shapes: `{"token"}`,
`{"thinking"}`, and a final `{"usage", "prompt_tokens",
"completion_tokens"}` when Ollama reports done. The endpoint relays
tokens verbatim and accumulates them for persistence. **Thinking is
streamed but never persisted** — it's process, not answer.

Failure behavior: if Ollama dies mid-stream the generator simply ends —
the client sees the stream close. There is no retry; chat is
best-effort by design.

### 7. Persistence — save_exchange

One context row (question, answer, persona, tokens), plus image rows
written to disk as `<chat-title>-<ctx-id>-<i>-<uuid>.<ext>`. The chat's
token accumulator grows. Then the exchange enters the vector index —
**best-effort**: wrapped in try/except because indexing is a memory
feature and memory features degrade, they never fail the chat.
Meta-questions ("what did we discuss") are excluded from indexing by
`INDEX_SKIP_RE` — they carry no topic content, only noise.

### 8. Post-stream background tasks

Both fire-and-forget, both after the response completes:

- **maybe_generate_title** — first exchange only, and only if the
  title still equals the truncated query (manual renames are never
  clobbered). Costs one small LLM call, once per chat, gated by the
  `auto_title` setting.
- **maybe_compress** — the memory write-path. Per-chat serialized by a
  lock because overlapping compressions would double-compress the same
  rows. See memory-system.md.

## Scar tissue — read this before editing this file

**2026-12 regression:** a refactor moved prompt-assembly constants out
of this router and accidentally stripped `SEGMENT_SIZE`/`KEEP_RAW`,
which the post-stream scheduling referenced. Python resolves names at
call time, so the import was fine; the `NameError` fired inside the
generator *after* the exchange was saved — compression silently never
ran again, `done` never reached the client, and because the frontend
treats stream-close as completion, **nothing visibly broke**. It was
found months later by reading the code, not by using the app.

Lessons baked into the system since:

1. `tests/test_stream.py` consumes the full SSE body and asserts
   `done` arrives — the class of bug now has a net.
2. Compression parameters are gone from the call site entirely:
   `maybe_compress(chat)` uses the defaults in `core/utils.py` — one
   definition site, nothing to strip.
3. The maintenance contract in [README.md](README.md) exists because
   the regression was invisible to every doc written before it.

## The done-event contract

Clients may treat stream close as completion, but `done: true` is the
only authoritative end — it carries the `chat_id` (essential for new
chats, where the client doesn't know the uuid yet) and confirms
persistence happened. If you add post-processing after the stream,
it goes **before** the done event or in background tasks — never after.
