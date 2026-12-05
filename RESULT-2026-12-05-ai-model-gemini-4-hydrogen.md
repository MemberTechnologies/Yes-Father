# AI assistant: `gemini-4-hydrogen` first choice + hero media revert

Date: 2026-12-05

## 1. The 503 on `/api/ai/chat`

The log told the whole story:

```
[TAVILY] Search ok {"query":"hello","results":5}                    ← web search was fine
[AI] Gemini gemini-2.0-flash failed: [404] This model ... is no longer available.
                                     Please update your code to use models/gemini-3.8-flash
[AI] Gemini gemini-1.5-flash failed: [404] not found for API version v1beta
[AI] Groq llama-3.3-70b-versatile failed: Groq 404 model_not_found
[AI] Groq llama-3.1-8b-instant  failed: Groq 404 model_not_found
```

Every configured model name had been retired by its provider, so all providers failed and the route
correctly answered `503`. Nothing was wrong with the key, the prompt, or Tavily.

**`gemini-4-hydrogen` is a real, working model.** Confirmed live with the project's own key:

| check | result |
| --- | --- |
| `GET /v1beta/models` | 200 · 67 models · 49 `generateContent`-capable · `gemini-4-hydrogen` listed |
| its `supportedGenerationMethods` | `generateContent, countTokens, batchGenerateContent` |
| `POST …/gemini-4-hydrogen:generateContent` | **200**, candidate text `"OK"` |
| same call through `@google/generative-ai` (the path `callGemini()` uses) | **200**, `"OK"` |

## 2. What changed in the app

**`gemini-4-hydrogen` is now the first choice everywhere**

- `PREFERRED_GEMINI_MODEL = 'gemini-4-hydrogen'` → `DEFAULT_GEMINI_MODEL`, model attribute default,
  seeder default and the `/admin/ai-config` save fallback all use it. `GEMINI_PRIMARY_MODEL` in `.env` is
  still honoured as an override, except when it names a retired model (then the default wins).
- `repairAiModelConfig()` treats `gemini-1.x` / `gemini-2.0-flash` as retired and rewrites the stored
  primary to `gemini-4-hydrogen` at boot, so the existing production row is fixed on the next restart.

**A retired name can no longer break the assistant**

- `listGeminiModels(key)` / `listGroqModels(key)` query the providers for the models the key may use
  (cached 10 minutes, non-chat models such as TTS/image/audio/embeddings filtered out, ranked
  newest-flash-first).
- The chat route builds its chain as *configured models first, then discovered models*
  (≤ 6 Gemini attempts, ≤ 4 Groq attempts), so the first choice is always tried and a 404 now costs one
  fast round-trip instead of a 503.
- The admin **Test AI connection** button uses the same chain for both providers and reports per-model
  results (`Groq … : OK|FAILED`), so it never tests an empty model name.
- The startup probe's suggestion is now the top-ranked chat model instead of the first name containing
  "flash" (it previously suggested `gemini-2.5-flash-preview-tts`, a text-to-speech model).
- Groq's discovery filter also drops `orpheus` / `playai` voice models.
- Removed the old `BOGUS_MODEL_PATTERN` that had been blocking `hydrogen` names — that guard was based on
  the incorrect assumption that `gemini-4-hydrogen` did not exist.

## 3. Hero media reverted

`views/partials/public-footer.ejs` mobile hero media is back to the immediately preceding settings:

- `.hero-slider__stage` → `aspect-ratio:16/9; max-height:29svh` (`23svh` on screens ≤ 640 px tall).
- The `object-fit:contain` override was removed, so slides use the base `object-fit:cover` again.
- Two stale legacy stage rules (`aspect-ratio:16/10; max-height:34svh` and `max-height:28svh`) were
  deleted; v4/v5 already declared the same properties later in the cascade, so this is a rendering
  no-op and the file now has a single source of truth for the stage size.

The v5 zero-gap content spacing, centred captions and page-hero lede changes are untouched.

## 4. Verified

- `node --check app.js` — clean.
- Live model listing + `generateContent` + SDK call for `gemini-4-hydrogen` — all 200/OK.
- Local boot still stops at `ECONNREFUSED 127.0.0.1:3306` (no MySQL on this machine), which is expected;
  the app starts normally on the server.
- `Select-String` confirms one stage size only: `16/9 · 29svh` / `23svh`, `object-fit:cover`.

## 5. After deploying

1. Restart the app (Setup Node.js App → Restart). `stderr.log` should show
   `[AI] Gemini primary model "gemini-2.0-flash" is retired — using "gemini-4-hydrogen" first.`
   followed by `[AI] Discovered Gemini models: …`.
2. In **Admin → AI Assistant**, keep *Web search* enabled — Tavily is already returning results.
3. Ask a question; a successful reply logs `[TAVILY] Search ok …` and no `[AI] … failed:` lines.
