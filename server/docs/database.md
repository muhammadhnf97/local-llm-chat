# Database reference

SQLite at `database/piclabel.db`, managed by Tortoise ORM
(`generate_schemas=True` — schema evolves by adding columns, there are
no migrations). Plus one **sqlite-vec virtual table** living in the
same file but outside the ORM.

```mermaid
erDiagram
    chat ||--o{ context : "has exchanges"
    chat ||--o{ segment : "has compressed memory"
    persona ||--o{ chat : "locked persona"
    persona ||--o{ context : "speaker"
    context ||--o{ image : "attachments"
    context ||--o{ context_vec : "embedding rowid = context.id"
```

## chat

One conversation.

| field | type | notes |
|---|---|---|
| id | int pk | internal |
| uuid | uuid unique | **the API identity** — external references always use this |
| title | char(255) | first 50 chars of first query, later rewritten by auto-title or rename |
| summary | text null | legacy single-summary field — superseded by segments, still fed into the watermark |
| last_summarized_context_id | int null | legacy compression watermark — still honored (max of this and segment end) |
| tokens | int | cumulative token usage, exchanges + compression cost |
| persona_id | fk → persona, null | the locked voice of this chat |
| created_at / updated_at | datetime | auto |
| created_by / updated_by | char(255) | audit strings, always "user" in practice |

Invariant: `persona_id` may only change while the chat has **zero**
context rows — enforced in `route_persona` logic, not in the schema.

## context

One exchange (question + answer pair). The fundamental memory unit.

| field | type | notes |
|---|---|---|
| id | int pk | ordering is chronological — `id` order is conversation order |
| chat_id | fk → chat | indexed |
| question | text | the user's message |
| answer | text | the model's full reply |
| persona_id | fk → persona, null | which persona answered — speaker attribution in re-injected history |
| tokens | int null | this exchange's usage |
| audit fields | | same as chat |

Invariant: rows are **immutable** once written. Memory machinery
(compression, retrieval) depends on ids never changing meaning.

## segment

A contiguous run of context rows compressed into one summary.

| field | type | notes |
|---|---|---|
| chat_id | fk → chat | indexed |
| start_id / end_id | int | the context.id range covered — contiguous, non-overlapping per chat |
| summary | text | ≤ 2000 chars, one plain paragraph, markdown stripped |

Invariants: segments never overlap; boundaries are semantic (topic
shifts), not fixed-size; summaries are generated **only from raw
exchanges** — never from other summaries, so compression drift cannot
accumulate. See [memory-system.md](memory-system.md).

## persona

A chat participant — owns its system prompt and optional model override.

| field | type | notes |
|---|---|---|
| name | char(255) unique | |
| prompt | text | system prompt body — the identity anchor `You are {name}.` is prepended at injection time |
| description | text null | routing blurb — what this persona is for |
| model | char(255) null | model override; null → resolution falls through to request/default |
| avatar | char(255) null | filename in uploads/; null → UI shows initial letter |
| is_builtin | bool | builtins can't be deleted; the Assistant seeds on first use |

## llm_model

An Ollama model known to the system.

| field | type | notes |
|---|---|---|
| name | char(255) unique | Ollama's name including tag, e.g. `qwen3.5:4b-mlx` |
| capabilities | json list | e.g. `["completion","thinking","tools","vision"]` — gates images and picker grouping |
| is_default | bool | at most one should be true — enforced by PATCH logic, not schema |
| enabled | bool | disabled models stay in the DB but leave the pickers |

`default_model()` helper (same file): first enabled model ordered by
`-is_default, name` that has `completion` capability. Returns None when
nothing qualifies — callers fall back to a hardcoded name.

## image

A user-uploaded image attached to one exchange.

| field | type | notes |
|---|---|---|
| context_id | fk → context, CASCADE | indexed; cascade is the only DB-level cascade in the schema |
| mime | char(50) | sniffed from bytes, never trusted from the client |
| path | char(500) | filename relative to `uploads/` — embeds a uuid, unguessable |

## setting

Key-value preferences.

| field | type | notes |
|---|---|---|
| key | char(64) pk | e.g. `auto_title` |
| value | text | stored as string; consumers parse ("true"/"false") |

`DEFAULTS` in the same file is the registry of known keys — a missing
row means the default, so the table only holds user overrides.

## context_vec — the vec0 virtual table

Not an ORM model. Created by `init_vec_table()` in `database/db.py`
using sqlite-vec:

```
CREATE VIRTUAL TABLE context_vec USING vec0(
    embedding float[768],   -- nomic-embed-text output dimension
    chat_id integer         -- partition key: searches are per-chat
)
```

- `rowid` **is** `context.id` — the join is implicit and intentional.
- Written on every non-trivial exchange (meta-questions about the
  conversation are excluded — they carry no topic content).
- Deleted explicitly when a chat is deleted (no cascade — it's outside
  the ORM).
- If the embedding model is unavailable, the exchange simply never
  enters the index — retrieval degrades, chat continues.

## Access pattern notes for agents

- Always query `Context` ordered by `id` — never rely on `created_at`
  ordering (same-second collisions are real).
- The compression watermark is `max(chat.last_summarized_context_id,
  max(segment.end_id))` — both halves are legacy-compatible; see
  memory-system.md for why both exist.
- Persona foreign keys are nullable everywhere and deletion nulls them
  — never assume a context row's persona still exists.
