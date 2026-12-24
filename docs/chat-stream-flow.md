# PicLabel — Request Pipeline

What happens between `POST /chat/stream` and the model seeing the prompt.

```mermaid
flowchart TD
    A[POST /chat/stream<br/>query + chat_id + debug flag] --> B{chat_id<br/>provided?}
    B -->|yes| C[Chat.get_or_none uuid<br/>404 if missing]
    B -->|no| D["Chat.create<br/>title = first 50 chars"]
    C --> E[build_messages]
    D --> E

    subgraph BUILD["build_messages — assemble prompt"]
        E --> F["Fetch raw tail:<br/>Context WHERE id > watermark"]
        F --> G["embed query → 768-dim vec<br/>used for gate + RAG"]
        G --> H["Load Segment rows for chat"]
        H --> I["Gate EACH segment summary:<br/>orientation → all injected<br/>else cosine_sim ≥ 0.5"]
        I --> J["Raw tail → user/assistant pairs<br/>each capped 1200 chars"]
        J --> O["Hybrid retrieval:<br/>vec KNN + BM25, chat-filtered"]
        O --> P["Score floors:<br/>vec sim ≥ 0.45 · BM25 ≥ 30% of top<br/>top 6, ≤800 chars each, id ≤ watermark"]
        P --> Q{hits found?}
        Q -->|yes| R["INJECT 'Relevant earlier exchanges'"]
        Q -->|no| S[skip]
        R --> T[Append user query]
        S --> T
    end

    T --> U{debug flag?}
    U -->|yes| V["SSE: structured debug event<br/>→ labeled panel under user bubble"]
    U -->|no| W
    V --> W["llm_stream → Ollama model<br/>SSE tokens → browser"]

    W --> X["save_exchange:<br/>INSERT Context row<br/>chat.tokens += usage<br/>store_exchange → vec + BM25<br/>(skipped for meta-questions)"]
    X --> Y["SSE: debug_usage event<br/>prompt/completion/total tokens"]
    Y --> Z["Background: maybe_compress<br/>if unsummarized ≥ 10:<br/>embed questions → split at topic shifts<br/>→ one Segment per topic chunk"]
```

## Layers

| Layer | Mechanism | Purpose |
|---|---|---|
| System prompt | `SYSTEM_PROMPT` constant | Persona + topic-shift rules + memory clause |
| Segment summaries | `segment` table, gated per segment by cosine sim / orientation regex | Gist of old topics, injected only when relevant |
| Raw tail | `Context` rows after watermark (`max(legacy_wm, last segment end_id)`), ≤1200 chars/exchange | Recent exchanges verbatim — the coherence layer |
| RAG hits | vec KNN (sim ≥ 0.45) + BM25 (≥ 30% of top), `id ≤ watermark`, ≤800 chars/hit, top 6 | Recall of older exchanges; may return zero |
| Question | user query, last message | What the model actually answers |

## Compression (see `segment-compression.md`)

`maybe_compress` runs after each answer: at ≥10 unsummarized rows it embeds
each question in the compress range (all but last 4), splits where
consecutive similarity < 0.4, merges groups < 2 rows, and writes one
`Segment` per topic chunk — summaries from raw rows only, no chaining.

## Retrieval index rules

- Meta/orientation questions (`INDEX_SKIP_RE`) are **never indexed** — not in vec, not in BM25
- Vectors embed `Q: {question}\nA: {answer[:300]}` — question carries the topic, short answer prefix limits filler/hallucination noise
- vec0 uses L2 distance on unit-norm embeddings → `cosine_sim = 1 − d²/2`; the 0.45 floor allows genuinely zero results

## Debug mode

`debug: true` on the request emits two SSE events:

1. `debug` (before streaming) — structured sections: system prompt, per-segment gate decisions (label, sim, injected/skipped), raw tail, RAG hits with candidate counts, question
2. `debug_usage` (after streaming) — real token counts: `prompt_eval_count`, `eval_count`, total

Rendered as a labeled collapsible panel under the triggering user bubble, with a copy-to-clipboard button.
