# RESULT — 2026-12-06 — The assistant answers in about a second (r27)

Revision: **`2026-12-06-r27`** · Test suite: **62/62 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## Problem

The chat widget felt very slow: the bubble sat on the typing dots for 10–15 s and often ended in
*“The assistant is temporarily unavailable”*. The request path did a campaign lookup **and** an optional web
search (up to 8–10 s) before contacting the model, then called the model **without streaming**, and walked up to
six model names **sequentially** — including names that no longer exist.

Measured before the fix (`scripts/probe-ai-latency.js`): headers 139 ms, **total 8 789 ms**, and the reply was
the failure message. The server log explained why:

```
[AI] gemini gemini-4-hydrogen failed: This operation was aborted          (never answers)
[AI] gemini gemini-3.8-flash failed: This operation was aborted           (never answers)
[AI] gemini gemini-2.5-flash failed: Gemini 404 … no longer available to new users
[AI] groq llama-3.3-70b-versatile failed: Groq 404 … does not exist or you do not have access
[AI] groq llama-3.1-8b-instant    failed: Groq 404 … does not exist or you do not have access
```

## What changed

**Streaming.** `POST /api/ai/chat` now answers `text/event-stream` when the client asks for it: `{"delta":…}`
frames while the model writes, `{"done":true,…}` and `[DONE]` to close. `views/partials/chat-interface.ejs`
reads the stream with `getReader()` and paints the bubble on the first token (blinking `.yf-caret`), keeps the
partial answer if the stream breaks, and still understands a plain JSON reply. The JSON path is unchanged for
other clients, so the existing endpoint contract and tests keep working.

**A hard reply budget.** `AI_REPLY_BUDGET_MS` (9 s default) caps the whole reply; `AI_CONTEXT_BUDGET_MS` (2.5 s)
caps the campaign lookup; `AI_SEARCH_TIMEOUT_MS` (3 s) caps Tavily/SearXNG (previously hard-coded 10 s / 8 s);
`AI_MODEL_TIMEOUT_MS` (7 s) caps one model attempt, with `firstTokenTimeoutMs` (a short leash) applied until the
first token so a silent model is dropped quickly while a model that is answering is never cut off.
`withDeadline()` races every optional step against its budget.

**Parallel providers.** `generateAssistantReply()` starts the first model of Gemini **and** Groq at the same
time; the first token wins and `abortOtherLanes()` cancels the loser (via the new `options.signal` support in
`callGemini`/`callGroq`). Only if nothing streams are the remaining models walked, still inside the budget.

**Discovery before configuration.** `probeAiProviders()` now warms both model caches at boot
(`listGeminiModels`/`listGroqModels`), `aiCandidatesFor()` prefers models the key actually lists and ranks
small/“lite” variants first, and names that 404 (30 min) or never produce a token (5 min) are skipped
(`aiNoteModelFailure`). `rankGeminiModels()` also drops AQA models.

**No DB work on the response path.** The conversation row is written with `recordAiConversation()` (fire and
forget) and the configuration row is cached 10 s (`getAiConfigCached`, invalidated when the admin saves the AI
form).

**Parallel context.** The campaign lookup and the site map now run together, and a question that clearly asks
about the outside world starts its web search at the same time instead of after the lookup.

## Verification

Measured on this machine with `scripts/probe-ai-latency.js` (production keys, healthy connection):

| request | before | after |
| --- | --- | --- |
| stream, “Who is Governor Hyacinth Alia?” | 8 789 ms → failure | headers 147 ms · **first token 1 118 ms** · total **1 261 ms** |
| stream, “Summarise the manifesto priorities…” | — | first token 1 084 ms · total 1 279 ms |
| stream, “What is the latest news…?” | — | first token 801 ms · total 947 ms |
| JSON, “How can I contact the campaign?” | — | total 1 011 ms |

- `npm test` → **62/62**, including a new test that asserts the widget streams (`text/event-stream`,
  `getReader(`, caret), that validation answers in under 2 s, that a disabled assistant answers `503` in under
  3 s, and that the budget/streaming/race design is still present in `app.js`.
- `node --check app.js` clean; `scripts/probe-ai-latency.js` retained (documented in the README) as the quick
  way to re-measure a deployment.
