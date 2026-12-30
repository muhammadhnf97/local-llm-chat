# Memory system — compression, retrieval, injection

The hardest part of the backend, and the reason the product exists.
Design rationale lives in top-level `docs/segment-compression.md` and
`docs/reliable-topic-and-context-management.md`; this document is the
implementation manual.

## The problem in one sentence

Context windows are finite and attention is noisy, so memory must be
**selective**: compress the old, keep the recent raw, retrieve the
relevant — and show the user exactly what was injected.

## Architecture: one write-path, one read-path, two indexes

```mermaid
flowchart LR
    subgraph WRITE["write-path — after each exchange"]
        SE[save_exchange<br/>context row — ALWAYS written] --> IDX{meta-question?<br/>INDEX_SKIP_RE}
        IDX -->|no| VEC[context_vec — embedding<br/>rowid = context.id]
        IDX -->|yes| SKIP[row kept in context table<br/>no embedding written<br/>derived index only]
        SE --> CMP[maybe_compress<br/>background, per-chat lock]
        CMP --> SEG[segment rows<br/>semantic boundaries]
    end
    subgraph READ["read-path — build_messages, every request"]
        W[watermark] --> SUM[segment summaries<br/>similarity-gated]
        W --> TAIL[raw tail<br/>uncompressed rows]
        QV[query embedding] --> KNN[vector KNN<br/>sim ≥ 0.45]
        Q --> BM[BM25 keywords<br/>rel floor 0.3]
        KNN --> MERGE[merged, ≤ 6 hits<br/>only rows ≤ watermark]
        BM --> MERGE
    end
    SEG -.summarized by.-> SUM
    VEC -.searched by.-> KNN
```

## Write-path: compression (core/utils.py)

### Trigger and watermark

`maybe_compress` runs as a background task after every streamed
exchange. The watermark — the boundary between compressed history and
raw tail — is:

```
max(chat.last_summarized_context_id, max(segment.end_id))
```

Two sources because the legacy single-summary mechanism predates
segments; honoring both means old databases migrate forward without a
migration. If both halves ever disagree, the larger value wins —
compression is conservative: better to recompress nothing than to lose
raw rows.

### The compression algorithm

1. Fetch unsummarized rows (id > watermark).
2. Bail unless at least `SEGMENT_SIZE` (10) exist — small tails stay raw.
3. Candidates = all but the last `KEEP_RAW` (4) — the newest exchanges
   always stay verbatim; summarization is for settled history.
4. **Semantic boundary detection**: embed each question; split where
   consecutive cosine similarity drops below `SHIFT_THRESHOLD` (0.4).
   Missing embeddings (no embed model) → no splits, one big group.
5. **Merge runts**: groups smaller than `MIN_SEG_ROWS` (2) merge into
   the previous group; boundary cases at the tail/head merge forward.
6. One LLM call per group: summarize into ONE plain paragraph
   (< 100 words, markdown stripped, ≤ 2000 chars). Speaker-labeled
   input (`Q(user):` / `A(persona):`) so multi-persona history keeps
   attribution.
7. One `segment` row per group. Summaries are generated **only from raw
   exchanges** — never from other summaries. No chaining means
   compression drift cannot accumulate; this is a core invariant.

### Serialization

`_compress_locks` — one asyncio.Lock per chat id, created on demand.
Overlapping background tasks would compress the same rows twice;
the lock makes compression idempotent-per-chat. The lock dict grows
unboundedly in theory; in a single-user local app this is fine — noted
for completeness, not as a bug.

## The indexes

### Vector index — core/rag.py + sqlite-vec

`context_vec` stores the embedding of `Q: {question}\nA: {answer[:300]}`
per exchange (answer truncated — the question dominates semantic
identity, and 768-dim vectors aren't free). Search: KNN over-fetch of
45 candidates, filtered to cosine similarity ≥ `MIN_VEC_SIM` (0.45),
capped at 15. The L2-to-cosine conversion (`1 - d²/2`) is exact only
for unit-norm vectors — nomic-embed-text output is unit-norm; if the
embed model ever changes, re-verify this.

### Keyword index — core/search.py

BM25 (bm25s + english stemmer) over the same Q/A text. The corpus is
**rebuilt lazily per chat** when the newest context id changes —
`_cache` keys on `(chat_id) → (max_id, retriever, ids)`. Hits are
floor-filtered: keep only scores ≥ 30% of the top score
(`BM25_REL_FLOOR`), which adaptively drops noise on weak matches.

Why both? Vector search catches paraphrase ("automobile" ≈ "car");
BM25 catches exact rare tokens (names, error messages, identifiers)
that embeddings blur. Neither is sufficient alone — this is the
standard hybrid-retrieval result, rediscovered empirically.

## Read-path: build_messages (core/prompting.py)

Assembly order, top to bottom — order matters because later content
looms larger in attention:

| # | section | when |
|---|---|---|
| 1 | `SYSTEM_PROMPT` — global behavioral rules | always |
| 2 | persona identity anchor: `You are {name}. {prompt}` | always |
| 3 | segment summaries | similarity ≥ 0.5 **or** orientation question |
| 4 | orientation instruction ("the summaries ARE your memory") | orientation only |
| 5 | raw tail exchanges (user/assistant pairs, ≤ 1200 chars each) | all rows above watermark |
| 6 | retrieved older exchanges (≤ 800 chars each, ≤ 6 hits) | rows at/below watermark only |
| 7 | web content from user-pasted URLs (see web-access.md) | when URLs present |
| 7b | carryover web pages from earlier exchanges | recent: last 4 exchanges; older: cosine ≥ 0.40 |
| 8 | the user's query (+ images if any) | always, last |

### Key decisions, and why

- **Summaries are similarity-gated.** Every segment summary is embedded
  (cached per `(chat_id, text)` — texts are immutable so the cache
  never stales); injected only if cosine sim ≥ `SUMMARY_SIM_THRESHOLD`
  (0.5) — *except* orientation questions ("what did we discuss?"),
  which force-inject everything because that IS the question.
- **Retrieval only reaches *below* the watermark.** Rows still in the
  raw tail are excluded from RAG hits — injecting them twice would be
  duplication the model can't distinguish from emphasis.
- **Merge order**: vector hits first, then keyword hits not already
  present, truncated to 6 — the injected block preserves that rank
  order, best first. Honest note: this ordering was never ablated;
  it is a judgment call, not a measured optimum.
- **Char caps** (`MAX_EXCHANGE_CHARS` 1200, `MAX_HIT_CHARS` 800) are
  the crude token-control mechanism — crude but predictable, which is
  what you want in a system the user can audit.

### Image re-injection

When the query matches `IMAGE_REF_RE` ("image", "photo", "gambar",
"foto", ...), images from recent raw-tail exchanges are re-encoded to
base64 and re-attached — capped to the most recent
`IMAGE_REINJECT_LIMIT` (4) exchanges. Rationale: vision models can't
"remember" pixels from text history; if the user says "what about that
image", the image must travel with the prompt again.

### The debug dict

Returned alongside the messages and emitted when `debug: true`. Exact
shape:

```python
{
  "system_prompt": ...,      # global + persona, concatenated for display
  "summaries": [             # one entry per segment, injected or not
    {"label", "text", "similarity", "injected", "reason"}
  ],
  "orientation_match": bool,
  "threshold": 0.5,
  "raw_tail": [{"question", "answer", "persona"}],
  "rag": {
    "vector_candidates", "keyword_candidates", "merged", "shown",
    "exchanges": [{"question", "answer", "persona"}]
  },
  "web": [{"url", "title", "chars", "fetched", "error?", "carryover?", "reason?", "similarity?"}],
  "question": ...
}
```

Every injection decision appears here with its reason — `similarity`,
`below threshold`, `orientation question`. This is the product's
transparency bet made structural: the UI's debug panel is a direct
rendering of this dict, so **if you change injection logic, change the
debug dict in the same breath** — an invisible memory decision is a
regression of the product's core promise.

## Degradation ladder

Memory features fail soft, in this order of sacrifice:

1. No embed model → no vector indexing, no similarity gating (summaries
   inject only on orientation), no semantic boundaries (compression
   still works, one group per run), no re-embedding of queries.
2. BM25 corpus failure → keyword half empty; vector half unaffected.
3. Compression LLM failure → the background task dies silently; rows
   stay raw; nothing accumulates incorrectly.
4. Chat itself → never sacrificed. The user can always talk.

## Known limitations

- **Time does not exist in the prompt.** Rows have `created_at` in the
  database, but nothing in the injected content carries dates — raw
  tail entries, segment summaries, and the system prompt are all
  timeless. Temporal questions ("what did we discuss yesterday?") hit
  the orientation path and get topic answers, but the model cannot
  know which parts are recent; it must either admit ignorance or
  hallucinate ordering. Deliberately unfixed (2026-12): the fix is
  small — date-stamp tail entries and segment labels, anchor today's
  date in the system prompt — but no user workflow needs it yet.
  Revisit if time-scoped memory questions become a real usage pattern.
