# piclabel — agent notes

## Commit style
- NEVER commit without explicit user approval first. Present the change, wait for the go-ahead.
- Plain commit messages: NO "Generated with Devin" trailer, NO "Co-Authored-By" line (user preference, 2026-12).
- Thematic commits — split by concern even when files interleave; repo history follows feat/fix/chore/docs prefixes.

## Verification
- Server: `uv run pytest` in `server/` (32 tests at time of writing).
- Client: `npx tsc -b`, `npx eslint <files>`, `npm run build` in `client/`.
- Regenerate the API client after server endpoint changes: `npm run openapi` in `client/` (server must be running on :8888).

## Constraints
- User-initiated downloads only: never pull multi-GB model weights autonomously.
- Server usually runs already: `uv run uvicorn main:app --reload --port 8888`.
