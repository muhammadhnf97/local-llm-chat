# PicLabel — Request Pipeline

What happens between `POST /chat/stream` and the model seeing the prompt.

```mermaid
flowchart TD
    A["POST /chat/stream<br/>query + chat_id + model + persona_id?<br/>+ think + images + debug"] --> B{chat_id<br/>provided?}
    B -->|yes| C["Chat.get_or_none uuid<br/>404 if missing"]
    B -->|no| D["Chat.create<br/>title = first 50 chars initially<br/>(auto-title rewrites it after<br/>the first exchange, if enabled)"]
    C --> E[resolve persona]
    D --> E

    subgraph PERSONA["Persona & model resolution"]
        E --> F{"persona_id in request<br/>AND chat empty?"}
        F -->|yes| G["Persona.get_or_none<br/>persisted as chat persona"]
        F -->|no| H{"chat.persona_id<br/>set?"}
        H -->|yes| I["that persona<br/>(locked — immutable<br/>once messages exist)"]
        H -->|no| J["default_persona()<br/>builtin Assistant"]
        G --> K["model = persona.model<br/>→ body.model → ★ default"]
        I --> K
        J --> K
        K --> L["LLMModel.get_or_none<br/>caps → vision gate on images"]
    end

    L --> M[build_messages]

    subgraph BUILD["build_messages — assemble prompt"]
        M --> N["System: SYSTEM_PROMPT<br/>(global rules)"]
        N --> O["System: 'You are {name}. ' +<br/>persona.prompt — name anchor<br/>fixes identity confusion"]
        O --> P["Fetch raw tail:<br/>Context WHERE id > watermark"]
        P --> Q["embed query → 768-dim vec<br/>used for gate + RAG"]
        Q --> R["Load Segment rows for chat"]
        R --> S["Gate EACH segment summary:<br/>orientation → all injected<br/>else cosine_sim ≥ 0.5"]
        S --> T["Raw tail → user/assistant pairs<br/>each capped 1200 chars"]
        T --> U["Re-attach images from recent<br/>exchanges when query refs them<br/>(≤4 exchanges)"]
        U --> V["Hybrid retrieval:<br/>vec KNN + BM25, chat-filtered"]
        V --> W["Score floors:<br/>vec sim ≥ 0.45 · BM25 ≥ 30% of top<br/>top 6, ≤800 chars each, id ≤ watermark"]
        W --> X{hits found?}
        X -->|yes| Y["INJECT 'Relevant earlier exchanges'"]
        X -->|no| Z[skip]
        Y --> AA[Append user query<br/>+ images if vision model]
        Z --> AA
    end

    AA --> AB["SSE event 1: {persona, persona_avatar}<br/>→ name + avatar on bubble<br/>from the start"]
    AB --> AC{debug flag?}
    AC -->|yes| AD["SSE: structured debug event<br/>→ labeled panel under user bubble"]
    AC -->|no| AE
    AD --> AE["llm_stream → persona's model<br/>SSE tokens + thinking → browser"]

    AE --> AF["save_exchange:<br/>INSERT Context (persona_id)<br/>chat.tokens += usage<br/>store_exchange → vec + BM25<br/>(skipped for meta-questions)"]
    AF --> AG["SSE: debug_usage event<br/>prompt/completion/total tokens"]
    AG --> AH["SSE done: {chat_id, persona, done}<br/>(client abort mid-stream = nothing saved,<br/>bubbles roll back, input restored)"]
    AH --> AI["Background: maybe_compress<br/>if unsummarized ≥ 10:<br/>embed questions → split at topic shifts<br/>→ one Segment per topic chunk"]
    AI --> AJ["Background (first exchange only):<br/>maybe_generate_title — 3-6 word<br/>topic title, gated by auto_title setting,<br/>never clobbers manual renames"]
```

## Layers

| Layer | Mechanism | Purpose |
|---|---|---|
| System prompt | `SYSTEM_PROMPT` constant | Global rules: honesty, relevance, memory clause |
| Persona prompt | `persona.prompt` — the chat's single persona | Role/behavior; **replaces** the old `llm_model.prompt` |
| Segment summaries | `segment` table, gated per segment by cosine sim / orientation regex | Gist of old topics, injected only when relevant |
| Raw tail | `Context` rows after watermark (`max(legacy_wm, last segment end_id)`), ≤1200 chars/exchange | Recent exchanges verbatim — the coherence layer |
| RAG hits | vec KNN (sim ≥ 0.45) + BM25 (≥ 30% of top), `id ≤ watermark`, ≤800 chars/hit, top 6 | Recall of older exchanges; may return zero |
| Question | user query (+ images for vision models), last message | What the model actually answers |

## Persona & model resolution

Every chat has **exactly one persona** (`chat.persona_id`, FK), and it is
**locked once the conversation has any messages**:

- New chats auto-assign the builtin `Assistant` unless the user picks one
  on the new-chat screen — the pick travels as `persona_id` in the first
  request and is persisted then
- `persona_id` in later requests is **ignored** — locking exists because a
  foreign voice in the raw tail is structurally indistinguishable from the
  model's own: a switched-in persona reads another persona's answers as
  *its own history* and the identity breaks (observed live: a persona
  claimed the previous one's name and plans). Locking kills the bug class
  by construction; the header chip and input-bar indicator are read-only
  on existing chats
- Fallback chain: request override (empty chat only) → chat's persona → `Assistant`

The persona system layer is `You are {name}. {prompt}` — the name anchor
gives the model ground truth for "who are you" and ties the speaker
labels in history to its own identity.

Model resolution is a separate chain: `persona.model` → request `model` → ★ default model. A persona can pin its own engine; otherwise the input-bar dropdown wins.

`llm_model.prompt` is **gone** — field dropped from schema and DB. Personas own the system prompt.

## Persona avatars

`persona.avatar` is an optional image filename in `server/uploads/`:

- Upload via `PATCH /personas/{id}` (`avatar` data-URL; `""` clears); creation accepts it too
- **Validated server-side**: must sniff as real png/jpg/gif/webp magic bytes, decoded size ≤ 1 MB — fake or oversized data-URLs get a 400
- Served at `GET /personas/{id}/avatar`; the client falls back to a colored initial letter when absent or broken
- Uploaded files get meaningful names: `persona-{name}-{id}.{ext}` for avatars, `{chat-title}-{context-id}-{n}.{ext}` for chat images
- `avatar_url` flows through `PersonaOut`, `ChatPersonaInfo`, per-message `persona_avatar_url`, and the SSE events — bubbles show the picture, not just the name

## SSE event order (`/chat/stream`)

1. `persona` + `persona_avatar` — which persona is answering (drives the name label and avatar immediately)
2. `debug` — structured prompt sections (only when `debug: true`)
3. `thinking` / `token` — streamed as generated
4. `debug_usage` — real token counts (debug only)
5. `chat_id` + `persona` + `persona_avatar` + `done` — final event

## Compression (see `segment-compression.md`)

## Speaker labels

Compression input and RAG hit blocks render exchanges with attribution —
`Q(user): ...` / `A({persona}): ...` via `format_qa()`, resolved from each
row's `persona_id` at build time (falls back to `A(assistant)` for
pre-persona rows). This anchors the persona to its voice in every summary
and retrieved block. The **raw tail deliberately stays native roles** —
`user`/`assistant` messages are already unambiguous there — which is also
exactly why mid-chat persona switches are incoherent (see locking above).

`maybe_compress` runs after each answer: at ≥10 unsummarized rows it embeds
each question in the compress range (all but last 4), splits where
consecutive similarity < 0.4, merges groups < 2 rows, and writes one
`Segment` per topic chunk — summaries from raw rows only, no chaining,
and the summarizer sees speaker-labeled input so summaries attribute
naturally ("user asked X, Perlica explained Y").

## Retrieval index rules

- Meta/orientation questions (`INDEX_SKIP_RE`) are **never indexed** — not in vec, not in BM25
- Vectors embed `Q: {question}\nA: {answer[:300]}` — question carries the topic, short answer prefix limits filler/hallucination noise
- vec0 uses L2 distance on unit-norm embeddings → `cosine_sim = 1 − d²/2`; the 0.45 floor allows genuinely zero results

## Debug mode

`debug: true` on the request emits two SSE events:

1. `debug` (before streaming) — structured sections: system prompt (incl. persona prompt), per-segment gate decisions (label, sim, injected/skipped), raw tail, RAG hits with candidate counts, question
2. `debug_usage` (after streaming) — real token counts: `prompt_eval_count`, `eval_count`, total

Rendered as a labeled collapsible panel under the triggering user bubble, with a copy-to-clipboard button. Raw-tail and RAG entries carry the answering persona's name, so the panel mirrors the attribution the model sees.

## Reading history back

`GET /chat/{uuid}` paginates: newest-last pages of 100 exchanges with
`?before_id=` (exclusive cursor — the oldest context id you hold) and
`?limit=`; `has_more` flags older pages and user messages carry the
context row `id` as cursor. Segments are small and always returned in
full. The UI tops long conversations with a "load earlier messages"
button.

## Auto-titles

When `auto_title` is enabled (Settings → Optimization, default on), the
first exchange of a chat fires a one-shot background title generation —
3-6 words, input capped, never applied over a manual rename (guard: only
while the title still equals the truncated first query). The sidebar
refreshes itself via a `piclabel:chats-changed` window event a few
seconds after the first stream completes.
