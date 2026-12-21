# Notes — LLM Systems Concepts

Topics discussed while building the chat backend. Interview-prep reference.

> **Status note (segment architecture):** the memory sections below were updated for the
> segment architecture — per-topic `segment` rows with semantic boundaries
> replace the single `chat.summary` blob. See `segment-compression.md` for the
> current pipeline and `chat-stream-flow.md` for the request flow.

## Conversation memory architecture

Three complementary layers, each with a different job:

| Layer | Mechanism | Fidelity | Scope |
|---|---|---|---|
| Segment summaries | per-topic compression into `segment` rows | gist only | old topics, gated by relevance |
| Raw tail | last exchanges after watermark | verbatim | recent ~4-10 |
| Retrieval | vector + BM25 search over all exchanges | verbatim | any age, relevance-picked |

Key insight: **nothing is deleted, only hidden from the prompt.** "Excluded" = not sent to the LLM this turn, not lost — DB keeps everything.

### Segment compression (implemented)

- Trigger: ≥10 unsummarized Context rows (`SEGMENT_SIZE`)
- Compress range = all but last `KEEP_RAW=4`
- **Semantic boundaries**: embed each question, split where consecutive
  cosine sim < `SHIFT_THRESHOLD` (0.4); groups < `MIN_SEG_ROWS` (2) merge
- One `Segment` row + one summary LLM call **per topic chunk** —
  summaries generated from raw rows only, no chaining → no drift accumulation
- Watermark: `max(last_summarized_context_id, last segment's end_id)`
- Details: `docs/segment-compression.md`

### Why summary alone isn't enough

- Lossy by design: specifics (numbers, names, exact wording) evaporate
- Compounding drift across compression generations
- Covers everything equally — no relevance ranking

### Drift prevention (layered, not single-mechanism)

1. Summary prompt preserves facts/decisions/names
2. Retrieval surfaces verbatim exchanges from anywhere in history
3. Raw tail keeps recent context exact
4. Residual risk: fact dropped by summarizer AND missed by retrieval → invisible that turn (still in DB)
5. Production upgrade: structured memory extraction (`{key: value}` facts) instead of prose summary

## Embeddings & vector search (implemented)

### Core concepts

- **Embedding model**: text → vector (768 floats for nomic). Similar meaning = close vectors
- **Never mix embed models** — different models = different vector spaces, incomparable
- Chat model and embed model are independent — any combo works (qwen + nomic, GPT-4o + OpenAI embeddings, etc.)
- Vectors are **never sent to the LLM** — they're only for matching. LLM sees raw text
- Embed once at write time, reuse forever — never re-embed history per query

### sqlite-vec / vec0

- Virtual table inside same `piclabel.db` — `CREATE VIRTUAL TABLE ... USING vec0(embedding float[768])`
- SQLite extension mechanism: `conn.enable_load_extension(True)` → `sqlite_vec.load(conn)` → `enable_load_extension(False)`
- Extension loads **per connection**, not per database
- `rowid` = implicit PK, used as join key to `context.id`
- `distance` = computed at query time only (never stored); smaller = more similar
- Default metric L2; `distance_metric=cosine` configurable
- Column types: vector column + auxiliary columns (metadata, queryable)
- `chat_id` stored as aux column → filtered inside the vec query (`WHERE chat_id = ?`) — no overfetch hack needed

### RAG-over-history flow (implemented)

```
WRITE: Context.create → embed("Q:..\nA:..[:300]") → INSERT context_vec(rowid=context.id, chat_id)
       (skipped entirely for meta/orientation questions — INDEX_SKIP_RE)
READ:  embed(query) → vec KNN (sim ≥ 0.45 floor, top 15 pool)
       + BM25 keyword search (≥ 30% of top score)
       → merge, dedupe, keep id ≤ watermark, top 6 → inject as system message
```

- `chat_id` filter inside vec query — no global overfetch
- Score floors allow zero results — junk can't force its way in
- Meta-questions never indexed — they carry no topic content
- Hits restricted to `id ≤ watermark` — no duplication with raw tail

## Tool calling / function calling (designed, not built)

- Model emits structured `tool_calls` instead of text; your code executes; result fed back; model answers
- **The tool description IS the router** — no `if is_math()` logic needed; model matches intent to descriptions
- Never `eval()` model output — LLM-generated strings are untrusted input
- Ollama supports `tools=[...]` param on `client.chat`
- Small models (7B) are flaky at tool selection — production adds fallbacks

## Known limitations observed

- **qwen2.5:7b arithmetic**: failed `104726*332` (got 34,859,552 vs correct 34,769,032) — LLMs pattern-match digits, don't compute. Fix = tool use (calculator), not bigger prompts
- Math-specialized models exist (Qwen2.5-Math, DeepSeek-R1 distills, Mathstral) — better but still unreliable for exact arithmetic

## Deployment reality

- FastAPI+SQLite = cheap/free tier
- Ollama qwen2.5:7b needs ~5GB RAM → free tiers can't run it
- Options: home server + cloudflared tunnel ($0), small VPS (slow CPU inference), GPU instance ($$$), or cloud API (kills local-first story)

## Concurrency in Python

```
asyncio (default):        concurrency — coroutines take turns on 1 loop thread
asyncio.to_thread:        real OS threads from a pool (~40); GIL released
                          during I/O waits → effectively parallel for blocking calls
multiprocessing/workers:  TRUE parallelism — separate processes, separate
                          GILs/interpreters → real multi-core use
```

- **Event loop = 1 thread** — all `async def` coroutines share it cooperatively; `await` suspends on I/O, loop runs next ready task
- **GIL** — only one thread runs Python bytecode at a time; CPU-bound threads serialize regardless of core count. I/O waits release it → threads overlap
- **to_thread vs goroutine** — same goal (run blocking work off the main path), different machinery. Go multiplexes goroutines onto OS threads in user space (M:N); Python can't on one interpreter → asyncio (cooperative) + thread pool (preemptive, GIL-limited)
- **Workers cost** — each = full process: own interpreter, memory, app copy. No shared memory → coordination via external state (DB, queues). Our chat state already lives in SQLite → workers would stay consistent
- **When workers matter** — CPU-bound work (image processing, big transforms). Our workload = waiting on Ollama (I/O) → asyncio + to_thread is enough; workers would add RAM for zero gain

## The question that suddenly appear

→ `docs/questions.md`

## Interview answer cheat-sheet

- **RAG question**: fully covered — embeddings, semantic search, vector DB (sqlite-vec), architecture, tradeoffs (sqlite-vec vs dedicated DB, watermark vs per-turn summarization)
- **Agents/HITL question**: partial — multi-step pipeline yes, agentic workflows + human-in-the-loop not yet built (review queues, approval gates, feedback capture are the patterns)
- **Function calling question**: gap — designed but not implemented; calculator tool is the next feature
