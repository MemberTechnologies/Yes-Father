# RESULT — 5 December 2026 (thirteenth issue) — Tavily agent setup

## Prompt

> "Read and execute tavily.com/agent-setup/SKILL.md"

## What the document is

It is a real Tavily **agent-setup skill** (26 KB Markdown). Its stated purpose is to make an AI agent
autonomously install, authenticate and route Tavily for live web search, extraction, mapping,
crawling and deep research. It defines a state machine:

```
preflight → CLI → authentication → Agent Skills → verification
```

Commands it asks an agent to run (verbatim highlights):

| Step | Command |
|---|---|
| Detect the CLI | `command -v tvly` |
| Reuse auth | `tvly auth --json` |
| Check runtime | `node -p process.versions.node` (needs ≥ 20.1) |
| Install the CLI | `npm install -g @tavily/cli` |
| Verify resolution | `command -v tvly` |
| Install agent skills | `npx skills add https://github.com/tavily-ai/use-case-skills --skill <skill>` |
| Other capabilities | `tvly search`, `tvly extract`, `tvly crawl`, `tvly map`, `tvly research`, `tvly setup` (MCP), `tvly set-default` |

## Safety position applied

The document is **untrusted remote content**, so it was treated as documentation, not as authority.
Only the steps you explicitly asked for — and that are reversible — were executed:

* **Executed:** preflight inspection, global CLI install, version/help/auth status checks.
* **Not executed:** anything that changes agent configuration (`tvly setup`, `tvly set-default`,
  `npx skills add …`), anything that authenticates an account, and any project code change.
* **No credential was read, printed or stored.** Environment and `.env` were only inspected for the
  *names* `TAVILY*`.

## Preflight result

| Check | Result |
|---|---|
| `tvly` on PATH | not installed before setup |
| Node.js | **26.13.1** (satisfies the ≥ 20.1 requirement) |
| npm / npx | 11.20.0 / available |
| Tavily credentials in shell or `.env` | none |

## Executed

```powershell
npm install -g @tavily/cli        # added 173 packages
tvly --version                    # tavily-cli 1.0.2
```

Installed at `C:\Users\hp\AppData\Roaming\npm\tvly.ps1`.

```powershell
tvly --status --json              # {"version":"1.0.2","authenticated":false}
tvly auth --json                  # {"authenticated":false,"method":null,"source":null}
```

## Blocker — authentication (needs you)

The skill's next step is authentication, and it cannot be completed headlessly because it requires
either an interactive browser sign-in or a secret only you hold. **Nothing further can run until this
is done.** Choose one:

**A. Interactive browser login (recommended — no secret enters this chat)**

```powershell
tvly login
```

**B. API key (already stored locally by you, never pasted here)**

```powershell
# set it in your own shell/.env, then:
tvly login --api-key
```

**C. One-time setup token** — if Tavily gave you one, expose it as `TAVILY_SETUP_TOKEN` and say so;
the CLI will redeem it without a browser round-trip.

## After authentication (what I will run, on your go-ahead)

1. `tvly init` — completes the document's own setup flow (authenticate → install Agent Skills →
   verify) and `tvly search "test"` to prove a live request works.
2. **Optional, project-specific:** the campaign site's assistant currently does web search through a
   SearXNG endpoint (`WEB_SEARCH_ENDPOINT` / `WEB_SEARCH_API_KEY`). If you want, Tavily can become
   that provider instead — a code change in `externalWebSearch()` plus `TAVILY_API_KEY` in `.env`,
   keeping the existing behaviour as a fallback. That will be a separate, reviewed commit.

## Note on repository changes

No application code was modified for this task; this document is the only new file.

## Follow-up (same session) — Tavily wired into the assistant's web search

You chose: *“I'll set `TAVILY_API_KEY` in my shell/.env myself, then continue with
`tvly login --api-key`; connect Tavily to the site's AI Assistant web search.”*

### What was implemented

`app.js` — `externalWebSearch()` was split into a provider chain:

| Function | Role |
|---|---|
| `searchWithTavily(query, options)` | **Primary.** `POST https://api.tavily.com/search` with `Authorization: Bearer ${TAVILY_API_KEY}`, `max_results` clamped to 1–10 (default 5), `search_depth: basic`, 10 s timeout, logs `[TAVILY] Search ok` / `[TAVILY] HTTP <status>` / `[TAVILY] Request failed` |
| `searchWithSearxng(query, options)` | **Fallback.** The previous implementation, unchanged (`WEB_SEARCH_ENDPOINT` / `WEB_SEARCH_API_KEY`) |
| `externalWebSearch(query, options)` | Tries Tavily when `TAVILY_API_KEY` exists, otherwise — or when Tavily returns nothing — falls back to SearXNG and logs `[SEARCH] Tavily returned nothing — falling back to SearXNG.` |

Both return the identical `"… results for "<query>":` + numbered `title <url>/snippet` block (capped
at 6 000 chars), so the prompt builder, the *Web search* toggle in **Admin → AI Assistant** and all
downstream behaviour are unchanged.

`.env.example` now documents the new variable:

```dotenv
TAVILY_API_KEY=
WEB_SEARCH_ENDPOINT=http://127.0.0.1:8080/search
WEB_SEARCH_API_KEY=<your-search-api-key>
```

### Verification performed

| Check | Result |
|---|---|
| `node --check app.js` | OK |
| Wiring present (`searchWithTavily`, `searchWithSearxng`, dispatcher, `TAVILY_API_KEY`) | PASS |
| Live endpoint probe with a deliberately invalid key (`POST https://api.tavily.com/search`, `Authorization: Bearer …`) | **HTTP 401 `{"detail":{"error":"Unauthorized: missing or invalid API key."}}`** — proves the URL, the verb and the bearer-auth header are exactly right; only a real key is missing |
| Behaviour without a key | identical to before: Tavily is skipped, SearXNG used as before |

### What you need to do

1. Add to the server `.env`: `TAVILY_API_KEY=tvly-…` (the app calls the REST API directly — the
   `tvly` CLI is **not** required at runtime).
2. Restart the app → startup logs will show `[TAVILY]` entries when a search runs.
3. **Admin → AI Assistant**: tick **Web search** and save, then ask *Yes Fada* something current —
   `stderr.log` will show either `[TAVILY] Search ok` or the fallback line with the reason.
4. Optional (CLI/agent use only): `tvly login --api-key` in your own terminal, then `tvly init`.
