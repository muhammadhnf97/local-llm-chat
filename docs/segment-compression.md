# Segment Compression — How Old Chats Become Summaries

What happens after every answer: old exchanges get folded into topic summaries.
This doc explains the trigger, the split, and the summarize steps.

## The trigger

```
after EVERY answer → maybe_compress(chat)  [background task]

unsummarized = Context rows WHERE id > watermark
watermark    = max(legacy watermark, last Segment's end_id)

if len(unsummarized) >= 10  →  compress
else                        →  nothing
```

- `SEGMENT_SIZE = 10` — trigger threshold
- `KEEP_RAW = 4` — the newest 4 exchanges always stay raw (short-term memory)

## The compress range

```
unsummarized rows:  [1][2][3][4][5][6][7][8][9][10]
                              └── stays raw ──┘
to_compress = rows 1-6   (unsummarized[:-KEEP_RAW])
```

Only the compress range gets summarized; the raw tail is never touched.

## Step 1 — split by topic (embeddings, no LLM)

Each **question** in the compress range is embedded (nomic-embed-text),
then consecutive pairs are compared:

```
sim(q_i, q_i+1) >= 0.4  → same topic, keep together
sim(q_i, q_i+1) <  0.4  → topic shift → CUT
```

```
rows 1-3: valorant, pro scene, teams     → chunk A (game)
rows 4-6: satay, rendang, dessert        → chunk B (food)
```

- `SHIFT_THRESHOLD = 0.4` — cosine sim below this = shift
- Groups smaller than `MIN_SEG_ROWS = 2` get merged into a neighbor
  (no one-row segments)

Why questions only: the question carries the topic signal; answers are
long and noisy. (Retrieval uses `Q + answer[:300]` — different purpose.)

## Step 2 — summarize each chunk (LLM, one call per chunk)

Each chunk → one `llm_response` call with the compress prompt
(one plain paragraph, ≤100 words, no markdown) → one `Segment` row:

```python
Segment(chat=chat, start_id=chunk[0].id, end_id=chunk[-1].id, summary=...)
```

- 1 topic in range → 1 segment → 1 LLM call
- 2 topics → 2 segments → 2 calls
- Summaries are generated from **raw rows only** — no chaining,
  so drift does not accumulate across segments

## Result

```
segment table:   [rows 1-3 → "Valorant esports discussion"]
                 [rows 4-6 → "Indonesian cuisine: satay, rendang"]
raw tail:        rows 7-10 (verbatim, next compress range)
```

Next trigger: when rows after the newest `end_id` reach 10 again.

## Cost accounting

| Call | Model | Frequency |
|---|---|---|
| Answer prompt | selected chat model | every message (1×) |
| Boundary embeddings | nomic-embed | per compression (~6-10 calls) |
| Segment summaries | default model | per compression, 1 per topic chunk |

## Known limits

- **Consecutive-pair detection catches sharp shifts, not slow drift** —
  a gradual topic slide may stay in one segment
- **Follow-ups are the weak point** — "tell me more about that" embeds
  vaguely and can cause false splits or missed splits
- `SHIFT_THRESHOLD` is a tuned guess, same category as the summary gate
