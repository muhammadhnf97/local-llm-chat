# Phase 2 — Per-Segment Summaries

Replace the single `chat.summary` blob with one summary per topic segment.
Each segment = a contiguous run of exchanges compressed into its own gist.

## Goals

- Kill the "junk drawer" summary (esports + food + valorant blended into one paragraph)
- Kill chained-summary drift (each segment compresses raw rows, not summary-of-summary)
- Make topic shifts visible structure (segment boundaries)
- Give orientation queries a natural table of contents
- Reuse the existing similarity gate — per segment instead of per chat

## Non-goals (Phase 3 territory)

- Semantic boundary detection (embedding-distance topic shifts)
- Message classification (continuation/transition/return)
- The full topic ledger from `reliable-topic-and-context-management.md`

## Schema

```python
class Segment(Model):
    chat       = fields.ForeignKeyField("models.Chat", related_name="segments")
    start_id   = fields.IntField()   # first context.id in segment
    end_id     = fields.IntField()   # last context.id in segment
    summary    = fields.TextField()
    created_at = fields.DatetimeField(auto_now_add=True)
    updated_at = fields.DatetimeField(auto_now=True)

    class Meta:
        table = "segment"
```

- `start_id`/`end_id` reference `context.id` — contiguous ranges, no gaps
- The **current segment** is implicit: rows with `id > max(end_id)` are raw tail
- `chat.summary` / `chat.last_summarized_context_id` become legacy fields —
  kept for old chats, unused for new ones (see Migration)

## Compression flow (`maybe_compress` rewrite)

```
trigger:  unsummarized rows (id > last_segment.end_id) >= SEGMENT_SIZE (10)
action:   to_compress = unsummarized[:-KEEP_RAW]   (KEEP_RAW = 4, unchanged)
          prompt = SYSTEM compress prompt + raw rows of to_compress
          → Segment.create(chat, start_id=first.id, end_id=last.id,
                           summary=result)
```

- One LLM call per segment — same cost as today (~1 call per 6-10 rows)
- **No chaining**: each summary is generated from raw exchanges only
- The compress prompt stays as-is (one plain paragraph, ≤100 words, no markdown)

## Prompt assembly (`build_messages` changes)

```
1. system prompt                          (unchanged)
2. segment summaries                      (replaces single-summary gate)
   - current segment = rows after max(end_id) → raw tail
   - older segments: gate EACH by cosine sim vs query_vec
       sim >= 0.5 → inject that segment's summary
       orientation query → inject ALL segment summaries as TOC
3. raw tail                               (unchanged mechanics:
                                           id > max(end_id), ≤1200 chars)
4. RAG hits                               (unchanged, but watermark
                                           becomes max(end_id))
5. question
```

### Segment injection format

```
[system] Earlier topics in this conversation:
         - seg1: esports discussion (MLBB, LoL, teams, players)
         - seg2: Indonesian food (satay, rendang, coto makasar)
```

For gated (non-orientation) injection, only matching segments appear:

```
[system] Earlier related context:
         seg2: Indonesian food (satay, rendang, coto makasar)
```

### Summary-vec cache

Per-segment embeddings cached in memory like today:
`chat_id → {segment_id: (summary_text, vec)}` — re-embeds only when a
segment's summary changes (never, once created — summaries are immutable
per segment, simplifying invalidation vs today's chained blob).

## Migration

Existing chats have `chat.summary` + `last_summarized_context_id`:

- **Option A (recommended)**: leave legacy fields in place. `build_messages`
  uses segments if any exist, else falls back to legacy summary+watermark.
  New chats get segments from row 1. Old chats convert naturally: their
  remaining unsummarized rows form the first new segment when they fill.
- **Option B**: one-time script wraps `chat.summary` as a synthetic
  `Segment(start_id=1, end_id=watermark)` and clears legacy fields.
  Cleaner but lossy — the old summary is already drifted.

Recommend A — zero migration risk, graceful degradation.

## Edge cases

| Case | Handling |
|---|---|
| No segments yet (young chat) | raw tail covers everything; no summary layer |
| Orientation query, no segments | fall back to legacy `chat.summary` if present |
| Segment with 1 row | allowed (KEEP_RAW edge) — summary of single exchange is fine |
| Query matches multiple segments | inject all passing the gate, ordered by recency |
| Chat deleted | cascade deletes segments (FK) |

## Constants

```python
SEGMENT_SIZE = 10    # rows that trigger compression (was COMPRESS_EVERY)
KEEP_RAW     = 4     # unchanged
SEG_SIM_THRESHOLD = 0.5  # reuse SUMMARY_SIM_THRESHOLD
```

## Testing checklist

- [ ] New chat: first segment compresses at 10 rows, raw tail = last 4
- [ ] Food question after topic shift → only food segment injected
- [ ] "what did we talk about?" → all segment summaries as TOC
- [ ] Old chat (legacy summary) still works via fallback path
- [ ] Debug panel shows per-segment gate decisions + sim scores
- [ ] prompt_eval_count doesn't grow vs single-summary version

## What stays the same

- RAG retrieval (vec + BM25, floors, INDEX_SKIP, watermark→max(end_id))
- Raw tail caps (1200 chars), hit caps (800), top-6 hits
- SSE streaming, debug events, token usage
- `context` table — untouched; segments are a new table alongside
