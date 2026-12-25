# Docs Index

## Current — reflects the code as built

| Doc | Contents |
|---|---|
| `segment-compression.md` | How old exchanges become segment summaries: trigger → semantic boundaries → per-chunk LLM summaries |
| `chat-stream-flow.md` | Request pipeline: `POST /chat/stream` → prompt assembly → SSE → save → compress (with Mermaid diagram) |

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
⬜ segment topic labels (ledger naming)
⬜ per-message classification (continuation/transition/return)
⬜ precedence/conflict policy
⬜ num_ctx 8192 · stop button · 14B benchmark · eval set
⬜ Ollama model browser — fetch registry catalog, filter by local specs
  (RAM/chip, cross-platform: macOS + Linux) with fit verdicts + install
  button; detect whether Ollama is installed/running first
✅ Personas — `persona` table {name, prompt, description, model,
  avatar, is_builtin}; one persona per chat (`chat.persona_id`, default
  assistant-1); persona prompt replaces `llm_model.prompt` (dropped);
  per-persona model override; profile avatars (1 MB image upload,
  mime-validated); CRUD in Settings, pickers in chat header + input bar
⬜ Group chat (deferred) — multi-persona roster per chat, auto-routing,
  personas conversing; current design is strictly single-persona
```
