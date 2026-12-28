# Image Generation — design, implementation, and why it was removed

Status: **removed from the codebase (Dec 2026), uncommitted, restorable from this document.**
This note preserves everything learned so the feature can be rebuilt in hours, not re-researched in days.

## The goal

Let personas draw. User says *"draw me a cat shooting enemies with a water gun"* in chat
→ the chat model writes a detailed image prompt → an image model generates it →
the image lands in the assistant bubble.

## The validated core mechanism

**The LLM emits a directive; the server parses it.** The system prompt gains
(when — and only when — an image model is installed and enabled):

```
You can generate images. When the user asks you to draw, create, or generate
a picture or image (in any language), you MUST emit an image directive on its
own line in exactly this format:

[IMAGE: detailed english prompt describing the desired image]
```

Regex: `^\[IMAGE:\s*([^\]\n]+)\]\s*$` (MULTILINE — must be its own line).

**Spike-verified reliable on qwen3.5:4b (15/15 correct decisions)**:
direct English draw requests, Indonesian draw requests (cross-language works),
and — crucially — correct non-emission for topical-but-not-draw questions
("tell me about water guns") and capability questions ("can you draw?").
The model also writes genuinely good diffusion prompts (vivid, detailed, English).

**Capability gating is a hard invariant**: the directive rules enter the prompt
ONLY when an enabled image-capable model exists. A persona must never promise
drawings that cannot materialize.

## Pipeline design (was fully implemented)

- After the token stream completes: parse → strip directive from displayed text
  → generate → save exchange with `[drew image: <prompt>]` appended (memory
  honesty — compression/RAG see the fact of the drawing as text)
- SSE events: `image_status {generating, prompt}` → `image {id, url}` / `image_error`
- The `done` event carries the final clean `answer` — the client replaces the
  streamed text (the raw marker streams live before stripping; cosmetic, tolerated)
  — **client bug caught**: empty final answer is falsy, so check `!== undefined`
- Generation failure: never store an empty answer — store `[image generation failed]`
- Images attach to the exchange row with `kind = "generated"` (vs `"upload"`):
  rendered on the assistant side, **excluded from vision re-injection** (the model
  must never mistake its own artwork for user content), deleted with the chat
- Self-healing degradation: when the engine answers "not currently supported",
  cache the verdict → stop injecting the capability prompt → personas stop offering.
  One failure per process lifetime, then silence instead of repeated broken promises

## Why it cannot work today — the upstream wall

**Ollama shipped image generation experimentally in Jan 2026** (macOS-first, MLX-based
internally — `x/flux2-klein`, `x/z-image-turbo`). Mid-2026 the MLX engine rewrite
dropped the feature; every version since 0.32.5 hard-rejects:

```
POST /api/generate {"model": "x/flux2-klein:4b", ...}
→ 400 {"error": "image generation models are not currently supported"}
```

Verified against current `main` (server/routes.go aborts on CapabilityImage) and
empirically on the user's v0.40.25. Models still pull fine (5.7 GB quantized),
`/api/tags` still lists `capabilities: ["image"]` — the runner simply refuses.
There is no alternate endpoint, no flag, no workaround on current versions.
(Also: the official model page's usage examples contain a typo — `x/flux-klein`
instead of `x/flux2-klein` — don't be misled.)

Image generation API shape (for when it returns): standard `/api/generate` with
extra params `width`, `height`, `steps`; response `images` field = base64 PNG bytes,
`image_count`. Generation streams no progress — spinner, not progress bar.

## The alternative engine: mflux

mflux = MLX-native FLUX implementation, the standard for FLUX on Mac. ~50 MB with
all deps. klein-4B quantized fits 16 GB machines (fit verdict: comfortable;
z-image-turbo at 12.8 GB correctly verdicts wont_fit).

**Python version wall**: piclabel server runs Python 3.15; mflux pins
`mlx >=0.32,<0.33`; mlx 0.32.x wheels stop at Python 3.14; mlx 0.33 supports 3.15
but is excluded. Two resolutions, both validated as cheap:
- **downgrade server to Python 3.14** — one-line pyproject change, uv rebuilds the
  venv automatically, no dep conflicts expected (stack is mature), mflux in-process.
  Costs: lose crash/memory isolation (generation OOM could kill the chat server);
  must run generation on an executor thread
- **separate worker process** — uv-managed Python 3.14, tiny FastAPI service,
  generation isolated. The ComfyUI shape; architecturally better, operationally heavier

**Untested lead — blob reuse**: the 5.7 GB already in `~/.ollama` ARE the same
safetensors weights (Ollama stores image models as safetensors tensor layers).
If the tensor layout matches mflux's expectations, rearranging/symlinking blobs
skips the ~15 GB HuggingFace download entirely. Never investigated — start here
if rebuilding.

## Model facts (FLUX.2 klein 4B)

- 4B rectified-flow transformer, Apache 2.0, distilled: ~4 steps, no guidance/negative prompt
- inputs: prompt string + width/height/steps/seed — nothing else; English prompts strongly preferred
- also does image editing with reference images (same model — future expansion)
- sub-second marketing is RTX 5090; expect 20-60 s/image on a 16 GB Mac
- text encoder is Qwen3-4B inside the pipeline — total memory cost is more than
  the transformer alone; the ×1.25 fit heuristic roughly covers it

## Registry/distribution lessons (reused already)

- Ollama's registry speaks the **Docker Registry HTTP API** — lookup/pull machinery
  is docker-manifest-shaped; community models live in namespaces (`x/`, `gurubot/`)
  and ollama.com/search indexes only the official library namespace
- `x/flux2-klein:4b` = 5,726,794,092 bytes, resolvable via
  `registry.ollama.ai/v2/x/flux2-klein/manifests/4b`

## Rebuild checklist

1. Choose engine path: wait for Ollama (free), or mflux (python downgrade or worker)
2. If mflux: investigate blob reuse BEFORE downloading anything
3. Restore: capability injection + directive parsing in chat.py, imagegen service module,
   SSE events + client handling, `kind` on image rows, assistant-side rendering
4. The capability-gating invariant and degradation design above are load-bearing — rebuild them too
