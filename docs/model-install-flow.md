# Model Install Flow — registry search, fit verdicts, pull streaming

How the Settings → Models install feature works. The design rule: **discovery
and fit are custom invention** (Ollama has no registry-search API), **installation
and inventory are official Ollama machinery**.

```mermaid
flowchart TD
    A[You type in the search box] --> B{Contains a colon?}

    B -->|"qwen — no colon"| C["Server fetches ollama.com/search?q=…<br/>(the public website — no official API exists)"]
    C --> D["Parse server-rendered HTML<br/>for /library/ model links<br/>CUSTOM — degrades to zero results<br/>if the site redesigns"]
    D --> E["For each result: resolve real size<br/>from registry manifest, in parallel"]

    B -->|"qwen3:4b — with colon"| F["Exact lookup:<br/>registry.ollama.ai/v2/…/manifests/tag<br/>SAME protocol ollama pull uses"]
    F --> E

    E --> G["Fit verdict — CUSTOM heuristic:<br/>size × 1.25 vs your physical RAM<br/>comfortable / tight / won't fit"]
    G --> H["Cards rendered:<br/>name · real size · fit badge · install button<br/>already-installed filtered out"]

    H --> I{You click install}
    I -->|confirm dialog first| J["POST /api/pull to YOUR LOCAL Ollama<br/>OFFICIAL API — Ollama does the real download:<br/>resumable layers, dedup, integrity"]
    J --> K["Ollama streams layer progress<br/>↓<br/>our server relays it as SSE<br/>↓<br/>browser accumulates per-layer bytes<br/>= smooth monotonic progress bar"]

    K --> L{cancel ✕?}
    L -->|yes| M["Stream aborted — Ollama keeps<br/>partial layers; retry resumes"]
    L -->|"no — success"| N["Auto-sync: /api/tags + /api/show<br/>OFFICIAL API — capabilities into DB"]
    N --> O["Model appears in dropdowns<br/>chat-ready"]
```

## Key facts

**Search/discovery — custom.** No official registry-search API exists. Untagged
input substring-searches by scraping `ollama.com/search` (server-rendered HTML);
tagged input (`name:tag`) exact-lookups the registry manifest directly. The scrape
degrades to zero results if the site redesigns — never wrong results.

**Registry protocol.** `registry.ollama.ai` speaks the Docker Registry HTTP API
(`Accept: application/vnd.docker.distribution.manifest.v2+json`) — the same one
`ollama pull` uses. Bare model names live under `library/`; community models carry
their own namespace (`x/flux2-klein`, `gurubot/self-after-dark`). Sizes are real:
summed from layer metadata, never estimated.

**Publisher taxonomy, encoded in the name**: bare = official library, `x/` =
ollama's experimental sandbox, any other namespace = community user uploads
(unaudited weights — the UI badges them). Search results cover ALL of these:
the website search indexes community models too. Parsing relies on result anchors
carrying `class="group grid` — nav links don't — and strips the `library/` prefix
back off official hits. Results sort comfortable → tight → wont_fit → unknown size.
(History note: an earlier library-only regex silently dropped community results
and was misdiagnosed as a platform limitation — it never was one.)

**Fit verdict.** `size × 1.25` (weights + KV cache + compute overhead) vs physical
RAM (`sysconf`): `<50%` comfortable, `<75%` tight, beyond wont_fit. Conservative
because Apple Silicon shares RAM with the GPU and macOS caps GPU-allocatable
memory well below total. Advisory only — install stays clickable on red.

**Pull streaming.** `POST /api/pull` to the local daemon streams per-layer JSON
(`status`/`digest`/`completed`/`total`). The server relays as SSE; the client
accumulates per-layer bytes monotonically and computes percent from the aggregate
(total done / total seen, capped at 99% until `success`) — eliminating the backward
jumps of naive per-layer percent. Known cosmetic residual: percent can dip slightly
when a large new layer first appears. Cancel = client aborts the stream; Ollama
keeps partial layers, retry resumes.

**Sync.** `/api/tags` + `/api/show` per model upsert rows with `capabilities`
(completion/vision/image/embedding/tools/thinking). Chat listings filter to
`completion`-capable models server-side (`/models?cap=…`). Pull completion triggers
sync automatically — no manual refresh needed. First `/models` call on an empty DB
syncs once; afterwards sync is manual-button-only (model inventory changes rarely).

**Ollama presence detection.** `/ollama/status` distinguishes not-installed
(`ollama` binary or `/Applications/Ollama.app`), not-running (`/api/version`
unreachable), and running — the settings tab renders banner/download-button
accordingly. Installer downloads are approval-gated with a confirm dialog and
point at official URLs only.

**Settings modal state.** The modal stays mounted when closed (hidden, not
unmounted) — pull progress, cancel control, and completion refetch survive
close/reopen. Discovered as a bug: conditional rendering destroyed in-flight
pull tracking.
