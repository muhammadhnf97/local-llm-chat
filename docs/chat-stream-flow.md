# PicLabel — Request Pipeline

What happens between `POST /chat/stream` and qwen seeing the prompt.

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
        G --> H{summary exists?}
        H -->|no| I[skip summary]
        H -->|yes| J{orientation query?<br/>ORIENTATION_RE}
        J -->|yes| K["INJECT summary unconditionally<br/>+ counter-instruction"]
        J -->|no| L{cosine_sim ≥ 0.5?}
        L -->|yes| M["INJECT summary"]
        L -->|no| I
        K --> N["Raw tail → user/assistant pairs<br/>each capped 1200 chars"]
        M --> N
        I --> N
        N --> O["Hybrid retrieval:<br/>vec KNN + BM25, chat-filtered"]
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
    V --> W["llm_stream → Ollama qwen<br/>SSE tokens → browser"]

    W --> X["save_exchange:<br/>INSERT Context row<br/>chat.tokens += usage<br/>store_exchange → vec + BM25<br/>(skipped for meta-questions)"]
    X --> Y["SSE: debug_usage event<br/>prompt/completion/total tokens"]
    Y --> Z["Background: maybe_compress<br/>if unsummarized ≥ 10:<br/>compress all but last 4<br/>→ new chat.summary + watermark"]
```

## Layers

| Layer | Mechanism | Purpose |
|---|---|---|
| System prompt | `SYSTEM_PROMPT` constant | Persona + topic-shift rules + memory clause |
| Summary | `chat.summary`, gated by cosine sim / orientation regex | Gist of compressed history, injected only when relevant |
| Raw tail | `Context` rows after watermark, ≤1200 chars/exchange | Recent exchanges verbatim — the coherence layer |
| RAG hits | vec KNN (sim ≥ 0.45) + BM25 (≥ 30% of top), `id ≤ watermark`, ≤800 chars/hit, top 6 | Recall of older, already-summarized exchanges; may return zero |
| Question | user query, last message | What qwen actually answers |

## Retrieval index rules

- Meta/orientation questions (`INDEX_SKIP_RE`: "remember", "what did we", "our topics"…) are **never indexed** — not in vec, not in BM25
- Vectors embed `Q: {question}\nA: {answer[:300]}` — question carries the topic, short answer prefix limits filler/hallucination noise
- vec0 uses L2 distance on unit-norm embeddings → `cosine_sim = 1 − d²/2`; the 0.45 floor allows genuinely zero results

## Debug mode

`debug: true` on the request emits two SSE events:

1. `debug` (before streaming) — structured sections: system prompt, summary decision (injected/skipped + reason + similarity score), raw tail, RAG hits with candidate counts, question
2. `debug_usage` (after streaming) — real token counts: `prompt_eval_count`, `eval_count`, total

Rendered as a labeled collapsible panel under the triggering user bubble, with a copy-to-clipboard button.

## Feedback loop

`maybe_compress` runs after each answer: once ≥10 unsummarized rows accumulate, all but the last 4 are compressed into `chat.summary` (chained summary-of-summary) and the watermark advances. The next `build_messages` then treats those rows as "old" — reachable only via the gated summary or RAG hits.
