# Lessons learned

Real failures observed while building — each one taught more than the docs did.

## Semantic similarity ≠ entity precision (Messi vs Rossi)

**What happened:** User debated "Messi as goalkeeper" (rows 4-12), then asked about "Valentino Rossi transitioning to F1" (rows 14-18). The model repeatedly confused the two — answered about Messi when asked about Rossi, then mixed both entities in one reply ("Rossi playing as goalkeeper for Barcelona").

**Why it happened — three compounding causes:**

1. **Retrieval pulled Messi rows for Rossi queries.** "Transition to F1" semantically resembles the Messi-GK debate more than Rossi's own 4 exchanges. Vectors match topic similarity, not entity identity — "athlete + improbable career change" clusters Messi and Rossi together.
2. **Summary was Messi-saturated.** Rows 1-12 compressed into a summary that was ~90% Messi content; Rossi queries landed in a Messi-dominant context window → pattern-completion toward Messi.
3. **7B entity tracking is weak.** Small models drop subject switches mid-conversation, especially with structurally identical prompts ("X transitions to Y" for two different athletes).

**The lesson:** the memory system worked correctly — it *retrieved*; the model *confused* what it retrieved. Semantic search finds "similar meaning" but can't distinguish "same entity." This is a documented RAG failure mode.

**Production mitigations:**

- **Hybrid search** — keyword matching on "Rossi"/"Messi" disambiguates instantly; embeddings don't have to carry entity identity alone
- **Entity-aware chunking** — embed exchanges with entity tags, or keep subject explicit in embedded text
- **Bigger/better model** — entity tracking improves with scale, never fully solves it

**Verdict:** model-capability ceiling, not an architecture bug. The retrieval layer did its job.
