# Model management — registry, inventory, lifecycle

Everything about Ollama models: discovering them, installing them,
knowing what you have, removing them. Domain logic lives in
`core/registry.py`; the router is a thin translator.

## Two data sources, one abstraction

```mermaid
flowchart TD
    Q[query] --> S{search or exact?}
    S -->|substring| HTML[ollama.com/search<br/>scraped HTML — the ONLY<br/>substring search that exists]
    S -->|exact name:tag| MAN[registry.ollama.ai<br/>docker manifest API — the SAME<br/>protocol ollama pull uses]
    HTML --> PARSE[parse_search_page<br/>names + descriptions]
    PARSE --> SIZES[manifest per result<br/>real download sizes]
    MAN --> SIZES
    SIZES --> FIT[fit verdict<br/>size ×1.25 vs RAM fraction]
    FIT --> HITS[RegistryHit values<br/>fit-sorted]
```

Why this shape: there is **no official search API**. Substring
discovery is only possible through the server's own website HTML —
which is fragile by nature, so `parse_search_page` is written to
degrade to zero results rather than wrong results if the markup
changes. Exact lookup, by contrast, is rock solid: the docker-registry
manifest API is what `ollama pull` itself uses, so if the manifest
exists, the pull will work. Sizes come from real layer metadata —
having transferred only a few KB of JSON.

## The fit verdict

```
cost  = size_bytes × 1.25     (weights + KV cache + compute overhead)
comfortable:  cost < RAM × 0.5
tight:        cost < RAM × 0.75
wont_fit:     otherwise
unknown:      size or RAM unreadable → no verdict, never a guess
```

Conservative by design: Apple Silicon shares RAM with the GPU and
macOS caps GPU memory well below total. A wrong "comfortable" costs
the user a multi-GB download and a frozen machine; a wrong "wont_fit"
costs nothing but a missed experiment. Asymmetric consequences argue
for asymmetric caution.

## Origin taxonomy — encoded in the name

| pattern | origin | meaning |
|---|---|---|
| bare name (`qwen3`) | official | curated library (lives in hidden `library/` namespace) |
| `x/…` | experimental | Ollama's own sandbox — 3 models, not graduated |
| `anything/…` | community | user-published — unaudited weights, trust the publisher |

No lookup needed — the slash IS the information, exactly like Docker
Hub. `repo_path()` adds the implicit `library/` prefix for bare names
when hitting the registry API.

## Inventory lifecycle

```mermaid
stateDiagram-v2
    [*] --> Unknown: pull completes
    Unknown --> InDB: auto sync_models after pull
    InDB --> InDB: PATCH is_default / enabled
    InDB --> [*]: DELETE — weights + row gone
    note right of InDB
        capabilities refreshed by
        POST /models/sync (manual) or
        first-run auto-sync when table empty
    end note
```

### sync semantics — read carefully, they surprise

`sync_models` **upserts only**: every model Ollama reports gets a row
created or its capabilities refreshed. It **never deletes rows** — a
model removed outside the app (`ollama rm` in a terminal) lingers in
the DB as a ghost until someone deletes it through the UI (which
tolerates the missing weights — self-healing by design). Known
limitation, deliberately unfixed: bidirectional sync would need a
definition of truth for rows Ollama doesn't know, and the manual case
is rare. If it ever bites, the fix is one delete query in
`sync_models`.

Capabilities come from `/api/show` per model — `completion`,
`thinking`, `tools`, `vision`, `image`, `embedding`, `insert`.
Failure per-model degrades to `["completion"]` rather than failing the
sync.

### The default model contract

- At most one model has `is_default` — the PATCH endpoint clears all
  others first (two queries, not transactional — acceptable in a
  single-user local app).
- Deleting the default **promotes the first enabled model** — the
  system can never sit in a no-default state, which would break the
  fallback chain in chat.
- `default_model()` skips disabled models and models without
  `completion` capability — image generators are never chat fallback.
- Ultimate fallback when the table is empty: hardcoded
  `qwen3.5:4b-mlx` in `core/llm.py`. Note this is opinionated
  configuration disguised as a constant — fine for a personal project,
  worth extracting if anyone else ever runs this.

## The pull stream

`POST /models/pull` relays Ollama's ndjson stream as SSE:

```
ollama /api/pull ──ndjson──> endpoint ──SSE──> client
     {status, digest, total, completed}     {status, digest, total, completed}
     (plus terminal events)                  {status: "done"} | {error}
```

- Timeout is **none** — downloads legitimately take tens of minutes.
- `status: "success"` from Ollama ends relaying, then `sync_models`
  registers the model immediately — no manual sync needed.
- Client disconnect cancels the download (the stream context closes,
  Ollama aborts). This is deliberate: multi-GB accidents should die
  with the tab.
- Errors arrive **in-band** as `{error}` events, not HTTP codes —
  the HTTP 200 was already committed when streaming began. Clients
  must handle error events as first-class outcomes.
