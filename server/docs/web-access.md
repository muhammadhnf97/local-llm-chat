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

## Content images — evidence you can see

Pages carry images, and some of them are content rather than chrome.
The filter is two-layered. **Structural first**: images are harvested
from trafilatura's xml extraction, meaning only graphics inside the
article's content area are even candidates — banners, sidebar noise,
and ads live outside that region and never reach the list at all
(verified: an ad-heavy game wiki with Lootbar banners yields zero,
correctly). **Then the user's rule**: real alt text or skip — alt is
the relevance signal within the content. Svg-derived icons excluded,
`data-src` honored for lazy loading, cap 6 per page.

Crucially: **pixels are never downloaded.** Only the source URL and
alt text persist (`web_image` rows attached to the exchange); the
browser renders images straight from the origin site in the chat UI,
beneath the assistant's answer. No vision tokens, no storage, no
pipelines — the model never "sees" them at all. Broken/hotlink-blocked
images hide themselves client-side.

Honest noise note: the filter is the user's explicit spec and favors
inclusion — chrome images with good accessibility discipline
(Wikipedia logos, "edit" icons) slip through alongside real content.
The cost of noise is scrolling past small thumbnails; the cost of
over-filtering would be missing the content that matters. Asymmetric
consequences argue for the simple rule.

## Links in extracted text

Extraction keeps links (`include_links=True`) so the model can mention
a page's onward URLs in its answer — the manual recursion loop: the
model reads, references the interesting link, the user pastes it.
Automatic recursion is deliberately absent: fetching is trivial but
*judging which link matters* requires the model in a decision loop —
that is tool-calling territory, documented in the roadmap conversation.

## The fetch loop — the model can navigate

Since the tool-loop feature, extraction also harvests each page's **nav
map** (`extract_links` — anchor href+text pairs, internal-first then
shallow-first so top-level pages like /about and /careers survive the
cap; measured problem: a busy homepage carries 166 anchors and document
order buries the nav). The digest rides in the injection after the page
text — the model cannot fetch a page it does not know exists — and is
stored on the `web_page` row as a JSON column (a link is a property of
its page, not an independent artifact).

When web content is in play (fresh paste, or the chat has any stored
pages), the model is offered a `fetch_page` tool plus an instruction
message. The endpoint then runs a **bounded observe-decide-act loop**:

- each iteration streams normally; tool calls arrive as whole objects
  in the stream (measured behavior of Ollama streaming + tools)
- calls execute server-side with guards: absolute http(s) only, never
  the same URL twice in a request, at most `MAX_TOOL_PAGES` (4) per
  message, at most `MAX_CALLS_PER_ITER` (2) parallel
- hard bound: `MAX_TOOL_ITERATIONS` (3); the final pass runs tool-less,
  which forces a plain answer — the loop terminates by construction
- tool-fetched pages join the evidence record exactly like pasted ones:
  embedded, stored with links, images harvested, carryover-eligible

Verified end to end with the local 4B model: "check the careers"
resolved /id/careers/ from the nav digest and answered from real
content. Small-model reliability note: whether the model chooses the
tool at all is behavioral, not guaranteed — the instruction wording is
the lever, tune it there if it under- or over-fetches.

## Memory interaction — deliberately none

Fetched page text never enters the retrieval indexes. Indexing embeds
`question + answer` only, and pages are neither — they're evidence,
not conversation. The exchange itself indexes normally; if the answer
digested the page well, the digest is what memory keeps. Stale web
text looming in future prompts is exactly the pollution the indexing
gate exists to prevent.

## Carryover — pages survive into follow-ups

Fetched pages are **stored** (`web_page` table: url, title, the text
exactly as injected, and an embedding of title + lead text) so that
follow-up questions can re-receive the content without re-downloading.
Without this, every follow-up was blind — the model lost the page the
moment the exchange ended and would even deny it could read links at
all (observed in practice). Storage over re-fetching: zero latency,
zero repeated load on the site, and a faithful audit record. The
refresh contract is manual: paste the link again, get fresh content.

The trigger mirrors the memory system's own dual structure:

- **Follow-up window** — a page fetched within the last
  `CARRYOVER_WINDOW` (4) exchanges rides free. Terse follow-ups
  ("and the second point?", "I mean the site") carry almost no
  semantic signal — measured at 0.37 cosine, below noise — so no
  relevance gate can catch them. Recency has to.
- **Similarity gate** — beyond the window, the page must earn
  re-entry: `cosine(query, page) >= CARRYOVER_SIM` (0.40), measured
  against real usage: topical follow-ups score 0.42–0.50, topic drift
  0.31–0.34. The query embedding is already computed for memory
  retrieval, so the gate is nearly free.

Caps: at most `CARRYOVER_MAX_PAGES` (2) carryover pages per message,
newest first, deduplicated by URL, and never duplicating a page that
was fresh-fetched in the current message. Re-injected content is
framed as *"shared earlier, content as fetched at the time"* so the
model does not mistake it for a fresh paste.

## Debug visibility

`debug.web` — one entry per detected URL: `{url, title, chars,
fetched, error?}`, plus `carryover, reason, similarity` on re-injected
entries. Rendered in the debug panel as its own section, green for
fetched, red for failures, carryover entries annotated with their
trigger. The auditability promise extends to external evidence: the
user can always verify what the model was shown, and why.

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
