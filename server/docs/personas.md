# Personas — voices with opinions about models

A persona is a chat participant that owns three things: a system
prompt (its personality), a description (its routing blurb), and an
optional model override (its preferred brain). Domain helpers live in
`core/personas.py`; CRUD in `routers/personas.py`.

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Seeded: first use — ensure_personas()
    Seeded --> Active: Assistant (builtin)
    Active --> Active: PATCH — prompt/avatar/model evolve
    Created --> Active: POST /personas
    Active --> Deleted: DELETE — custom only
    Deleted --> [*]: refs nulled everywhere
```

### Seeding and the fallback chain

`ensure_personas()` creates the builtin **Assistant** when the table is
empty — called on first list, first chat creation, first legacy-chat
read. `default_persona()` resolves the builtin, falling back to the
first persona by id if the builtin is somehow gone. The chain never
fails: there is always *a* voice.

### The identity anchor

`persona_prompt(p)` = `You are {name}. {prompt}`. The name prefix is
not decoration — without it the model cannot distinguish itself from
the user in re-injected history, and multi-persona conversations
collapse into identity confusion. When editing prompt injection, never
drop the anchor; it is load-bearing for memory attribution.

### The lock — personas are immutable per chat

Once a chat has messages, its persona is frozen (enforced in
`route_persona`, routers/chat.py). Why: raw-tail history is re-injected
as user/assistant pairs; if the voice could change mid-conversation,
the model would read another persona's answers as its own. Speaker
labels (`A(coder):`) mitigate this in compressed summaries, but the
raw tail has no such protection — locking is the simpler correct
answer. Manual override is honored only while the chat is empty.

### Model override precedence

`persona.model → request body.model → default`. The override is how
"the coder persona uses the big model" happens without the user
thinking about it. Null means no opinion.

### Avatars

- Upload as data-URL in create/update; validated server-side by byte
  signatures (png/jpg/gif/webp), capped at 1 MB decoded — same strict
  `decode_image` as chat attachments.
- Stored in `uploads/` with a uuid in the filename; the URL carries
  `?v={filename}` so cache invalidation is free — a new upload is a
  new filename is a new URL.
- Tri-state semantics on update: `None` keep, `""` clear, data-URL
  replace. Replacing or clearing deletes the old file.
- No avatar → UI renders the initial letter; the backend simply
  returns null `avatar_url`.

### Deletion semantics

Builtin personas are immortal (`400` otherwise). Custom deletion:

1. Delete the avatar file from disk.
2. Null `persona_id` on all chats and context rows — history keeps its
   speaker labels (names are resolved at read time from surviving
   rows; nulled rows render as plain "assistant").
3. Delete the persona.

Nothing dangles, but note the lossy edge: compressed segments baked
the persona name into their summary text at compression time — those
survive deletion, which is correct (they're historical record, not
reference).

## Where personas interact with memory

- **Write-path**: compression input is speaker-labeled, so multi-persona
  history compresses with attribution intact.
- **Read-path**: re-injected raw tail and RAG hits carry persona names
  in both the prompt text and the debug dict.
- Deleting a persona mid-chat leaves the chat's `persona_id` null →
  next message falls through to the default persona. The voice
  changes, by design — a deleted persona can't keep speaking.
