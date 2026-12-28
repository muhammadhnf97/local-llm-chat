# Docs Index

## Current — reflects the code as built

| Doc | Contents |
|---|---|
| `segment-compression.md` | How old exchanges become segment summaries: trigger → semantic boundaries → per-chunk LLM summaries |
| `chat-stream-flow.md` | Request pipeline: `POST /chat/stream` → prompt assembly → SSE → save → compress (with Mermaid diagram) |
| `model-install-flow.md` | Registry search + install: scraping vs manifest API, fit verdicts, pull streaming, sync (with Mermaid diagram) |
| `image-generation.md` | REMOVED feature, fully documented: persona image generation — design, validated mechanism, upstream blocker, rebuild checklist |

## Vision / design north stars

| Doc | Contents |
|---|---|
| `reliable-topic-and-context-management.md` | Full memory architecture spec: 4 context layers, message classification, topic ledger |
| `handling-new-and-changing-topics.md` | Behavioral guide: how the model should treat topic shifts, uncertainty, verification |

## Reference / lessons

| Doc | Contents |
|---|---|
| `NOTES.md` | LLM systems concepts — memory layers, embeddings, sqlite-vec, tool calling, deployment |
| `lesson.md` | Real failure postmortems (semantic similarity ≠ entity precision) |
| `questions.md` | Design Q&A — why embeddings, why raw tail, trade-off tables |

## Roadmap

```
✅ prompt rules + gated summaries
✅ per-segment summaries (semantic boundaries)
✅ personas — table + avatars + per-persona model override; one persona
  per chat, LOCKED once messages exist (mid-chat switching is
  structurally incoherent — foreign voice in native-role tail); pickers
  are creation-time only; name-anchored system prompt (You are {name})
✅ speaker-labeled memory — Q(user)/A(persona) in compression input and
  RAG blocks; raw tail stays native roles
✅ chat robustness — graceful embed degradation, phantom-message
  rollback, per-chat compression lock, pytest infra
✅ stop button — abort streaming, rollback unsaved exchange
✅ ollama model browser — live registry search (family substring +
  exact-tag lookup), real sizes, per-machine fit verdicts, install with
  cancellable sse progress; ollama install/running detection
✅ auto-titles — one-shot background LLM title after first exchange,
  opt-out in Settings → Optimization; sidebar self-refreshes
✅ chat history pagination — before_id cursor, load-earlier button

⬜ cross-chat recall — memory is strictly chat-scoped; personas know
  nothing of other conversations. THE open memory frontier. Design
  questions: index scope per-persona vs global, injection gating,
  privacy expectations across chats
⬜ segment topic labels (ledger naming) — mostly display value for the
  utilities panel now; retrieval barely needs it
⬜ precedence/conflict policy — only if memory contradictions ever
  actually hurt in practice

✂️ per-message classification (continuation/transition/return) —
  OBSOLETE: semantic-boundary compression detects transitions
  implicitly, RAG handles topic returns by similarity. The per-message
  LLM-call design lost to the shipped machinery
✂️ num_ctx 8192 / 14B benchmark / eval set — memory architecture makes
  big context moot; 14B doesn't fit 16 GB; debug panel is the de-facto
  eval and has sufficed

⬜ Group chat (deferred — direct chat first) — multi-persona roster,
  addressing, per-persona invocation. KEY INSIGHT BANKED: per-persona
  perspective projection (own answers native assistant role, foreign
  answers folded into labeled user-side text) makes identity confusion
  structurally impossible; and the exchange-pair context table is
  fundamentally single-responder — group chat needs a message-table
  migration touching images, vec index, segments, compression, API
```
