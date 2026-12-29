# Web access — the provider-free layer

Direct URL fetching: when the user pastes a link in a message, the
server downloads exactly that page, extracts the readable text, and
injects it as evidence for the model. No search index, no provider,
no intermediary anywhere — plain HTTP, the same operation a browser
performs.

This is **layer 1** of internet access. Discovery ("which pages exist
about X?") is a different layer requiring a search index, which means
a provider — a deliberate decision, documented in the roadmap. This
document covers only what exists.

## Pipeline

```mermaid
flowchart LR
    Q[user message<br/>with a URL] --> D[find_urls<br/>detect, dedupe, cap 3]
    D --> F[fetch_page × N<br/>parallel, 10 s timeout]
    F --> EX[trafilatura<br/>boilerplate stripping]
    EX --> CAP[≤ 4000 chars/page]
    CAP --> INJ[system block before<br/>the user query]
    INJ --> LLM[model answers<br/>grounded in the page]
    F -.any failure.-> ERR[COULD NOT BE FETCHED<br/>injected instead — the model<br/>must say so, not guess]
```

## Core facts (core/webfetch.py)

- **Detection** — `find_urls` scans the raw query text; zero UI
  surface, paste-and-go. Trailing punctuation stripped (sentences end
  with periods; hosts don't). Deduped, capped at 3 per message — more
  is paste-accident, not intent.
- **Extraction** — trafilatura, because separating article from
  navigation/ads/footer is a measured, genuinely hard problem that
  regexes lose. Failure returns None → treated as "no readable
  content."
- **Caps** — 3 MB download ceiling, 4000 injected chars per page.
  The page is the *primary subject* of the query, so it gets a larger
  budget than memory hits (800–1200), but it is still a budget.
- **User-Agent** — a plain browser UA; some hosts serve degraded or
  blocked pages to obvious bot agents, and we are in fact acting as
  the user's browser.

## The failure contract — read this before editing

Every failure mode (timeout, non-200, oversized, unextractable)
produces a `FetchedPage` with `.error` set — `fetch_page` never
raises. Failures are **injected into the prompt** as explicit
"COULD NOT BE FETCHED" notices with instructions to admit it.

Why: an uninformed model hallucinates page content with perfect
confidence. An informed one says "I couldn't read it." Verified live
2026-12: a dead link produced "I could not access that page; the URL
resulted in a 404 error… I cannot say what it says." — that sentence
is the feature working, not failing.

## Memory interaction — deliberately none

Fetched page text never enters the retrieval indexes. Indexing embeds
`question + answer` only, and pages are neither — they're evidence,
not conversation. The exchange itself indexes normally; if the answer
digested the page well, the digest is what memory keeps. Stale web
text looming in future prompts is exactly the pollution the indexing
gate exists to prevent.

## Debug visibility

`debug.web` — one entry per detected URL: `{url, title, chars,
fetched, error?}`. Rendered in the debug panel as its own section,
green for fetched, red for failures. The auditability promise extends
to external evidence: the user can always verify what the model was
shown.

## Known limits

- **JS-rendered sites** yield nothing — trafilatura sees the empty
  shell. This is the single biggest real-world limitation and there
  is no cheap fix (the cheap fix is a 400 MB headless browser — not
  worth it).
- **Paywalled/login-walled** content fails as HTTP errors or thin
  extraction — honest failure, correctly reported.
- **No SSRF guard** — the server fetches whatever the user pastes,
  including LAN addresses. In a single-user local app this is a
  feature (reading internal docs!) not a vulnerability, but never
  expose this endpoint pattern in a multi-tenant deployment.
