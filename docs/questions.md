# Questions that suddenly appear

Random questions that pop up mid-build. One section per question.

## Why embed exchanges instead of just sending the context text again?

Raw text can't answer "is this similar?" — that's what embeddings exist for:

- **Keyword matching** fails on paraphrases ("the GOAT debate" won't match "Messi argument")
- **Send-everything** = the original token-bloat problem; also degrades attention ("lost in the middle")
- **Embedding** converts meaning → coordinates, so similarity = math (vector distance), not string comparison

### Trade-off table

| Approach | Cost | Recall |
|---|---|---|
| Send all raw text | huge tokens, slow | perfect recall, worse attention |
| Keyword search | cheap | brittle — exact words only |
| Embedding + top-K | tiny, fast | semantic match, can miss (observed: top-3 cutoff lost a relevant exchange) |

Production fix for misses: **hybrid search** — vectors for meaning + keyword match for exact terms.

## Why keep some exchanges raw instead of compressing everything?

- **Conversational locality** — recent turns are the most likely to be relevant (follow-ups, "what did I just say?")
- **Summary is lossy** — gist only; compressing everything = model can't quote anything precisely
- **Compression needs grounding** — each cycle feeds `old_summary + raw exchanges`; no raw tail = summary-of-summary drift

### The spectrum

```
all raw        → perfect recall, unbounded tokens (the original problem)
all summary    → bounded, but amnesiac — can't recall anything precisely
summary + tail → gist of old + exact recent  ← the balance we built
```

`KEEP_RAW=4` = verbatim buffer size; `COMPRESS_EVERY=10` = compression trigger. Same pattern as LangChain's summary buffer memory and ChatGPT's own compression.
