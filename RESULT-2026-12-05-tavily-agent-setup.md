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
