# RESULT — 4 December 2026 (third issue)

## Prompt

> "I am getting 503 … [stderr.log shows] `[ERROR] [FATAL] Startup failed … Error: SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD must be set in .env` … I also got this in the console: `Content-Security-Policy: The page's settings blocked an event handler (script-src-attr) … Source: this.style.display='none';this.parentEle…` … The cloudflare turnstile verification is also failing."

## TL;DR — three separate causes, all fixed or explained

| # | Symptom | Cause | Status |
|---|---|---|---|
| 1 | HTTP **503** on every page | `seedSuperAdmin()` threw because `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` were missing from `.env`; the `catch` in `start()` then called `process.exit(1)`, so **no process was listening** | **Fixed in code** (missing seed values are no longer fatal) + you must add the values to `.env` |
| 2 | `script-src-attr 'none'` CSP error | Inline `onerror="this.style.display=…"` on the assistant avatar and inline `onclick="openRoleEditor(…)"` in the admin page — blocked by helmet's default `script-src-attr 'none'` | **Fixed** (data attributes + `addEventListener`); CSP **not** weakened |
| 3 | Cloudflare Turnstile failing | Almost always a widget/hostname mismatch: the site key belongs to `yes-father.com`, so `wmca.online` is not an allowed hostname → no token → `verifyTurnstile()` returns `false` and every form is rejected | **Diagnostics added**; you must allow the domain on the widget (or disable Turnstile) |

## 1. The 503 — exact cause and fix

`stderr.log` showed the app dying at `seedSuperAdmin` (app.js:760). The old code was:

```js
if (!email || !password) throw new Error('SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD must be set in .env');
const existing = await db.Administrator.findOne({ where: { email } });   // checked too late
```

So the app refused to boot **even when a super admin already existed**, and any missing variable produced a hard crash → LiteSpeed had nothing to talk to → `503`.

**Immediate fix (server `.env`):**

```dotenv
SUPER_ADMIN_FULL_NAME=Super Administrator
SUPER_ADMIN_EMAIL=you@example.com
SUPER_ADMIN_PASSWORD=<a strong password, 8-128 chars>
```

Then **Restart** the Node app in cPanel. The account is created on the next boot. Once it exists you may delete those three lines again.

**Code fix (this commit)** — `seedSuperAdmin()` now:

1. looks for the configured email **or** any existing super admin **first** and returns early if one exists,
2. when none exists and the variables are missing, logs
   `[ERROR] No administrator exists yet and SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD are not set in .env …`
   and **keeps running**, so the public site stays online (only `/admin/login` is unusable),
3. rejects a seed password shorter than 8 characters with an explicit message instead of creating a weak admin.

## 2. The CSP error — inline handlers, and a broken avatar

The blocked source `this.style.display='none';this.parentEle…` is the assistant avatar's `onerror` in
`views/partials/chat-launcher.ejs` and `chat-interface.ejs`. It existed because the default avatar
pointed at `/uploads/assistant/default-avatar.png`, **a file that was never created** — so every page
had a broken image whose fallback handler CSP refused to run.

Changes:

- Both `<img>` tags now use `data-yf-avatar`; `chat-interface.ejs` attaches an `error` listener in JS
  (allowed by CSP) that hides the image and shows the "YF" fallback.
- A real default avatar is generated at boot: `public/uploads/assistant/default-avatar.svg`
  (340 bytes, created automatically — verified locally), and the three fallback paths in `app.js`
  now use `DEFAULT_ASSISTANT_ICON_SRC`.
- `views/admin/administrators.ejs` had three inline `onclick` handlers (role editor). They are now
  `data-role-edit` / `data-role-close` attributes handled by one delegated click listener.

**The CSP itself was not loosened** (`script-src-attr 'none'` stays), which is the secure option.

## 3. Turnstile failing

Cloudflare Turnstile **site keys are tied to a list of allowed hostnames**. Your key was created for
`yes-father.com`; served from `wmca.online` the widget cannot produce a token, so the server rejects
the submission ("Spam verification failed").

Fix in the Cloudflare dashboard: **Turnstile → your widget → Settings → Hostname Management**, add:

```
wmca.online
www.wmca.online
localhost
```

Also confirm the **secret key** in `.env` belongs to the *same* widget as the site key. To test
without Turnstile, clear **both** `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` and restart — the
widget disappears and verification is skipped (spam protection off).

**Diagnostics added (this commit):**

- `verifyTurnstile()` now logs the exact Cloudflare rejection:
  ```
  [TURNSTILE] Verification rejected by Cloudflare {"errorCodes":["invalid-input-response"],"hostname":"wmca.online", ...}
  [TURNSTILE] No token submitted — the widget did not render or was blocked …
  ```
  Codes to look for: `invalid-input-secret` (wrong secret), `invalid-input-response` (bad/expired
  token), `missing-input-response` (widget never rendered).
- Startup now warns when the keys are mismatched:
  - site key set + secret empty → "widget renders but verification is skipped";
  - secret set + site key empty → "no widget is rendered, so contact/login/register will always fail".

## 4. Other messages in your console (not bugs)

| Message | Explanation |
|---|---|
| `GET /favicon.ico 404` | Fixed: added `public/favicon.svg` plus `<link rel="icon">` in both the public and admin headers. |
| `This page is in Almost Standards Mode` | That was LiteSpeed's own 503 error page, not our templates (both headers start with `<!DOCTYPE html>`). It disappears once the app answers. |
| `Error: Promised response from onMessage listener went out of scope` | A browser-extension message, unrelated to this site. |

Also note: `stderr.log` shows `"appUrl":"https://yes-father.com"` — the server `.env` still has the
old `APP_URL`. Set it so email links and the startup banner match the domain:

```dotenv
APP_URL=https://wmca.online
DOMAIN=wmca.online
```

## Verification checklist

| Step | Expected |
|---|---|
| Restart in cPanel → `https://wmca.online/` | Home page (no 503, no "Index of /") |
| `stderr.log` | `[STARTUP] …` → `[DB] Connection established.` → `[SEED] Super Admin created: …` → `[SERVER] Listening on …` |
| `https://wmca.online/admin/login` | Sign-in form; sign in with `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` |
| Browser devtools console on any page | No `script-src-attr` violations |
| `/contact` form | Turnstile widget renders; submit succeeds (or Turnstile disabled) |
| `https://wmca.online/uploads/assistant/default-avatar.svg` | The YF avatar (created on first boot) |
| `https://wmca.online/favicon.svg` | The YF favicon |

## If the 503 returns

Read `stderr.log` first — it now carries the full reason. The three most common ones:

1. `[ERROR] [FATAL] Database connection failed …` → wrong `DB_*` values or MySQL down.
2. `SESSION_SECRET must be set and at least 32 characters long` → generate with
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
3. `[FATAL] HTTP server could not listen on socket …` → the proxy socket was not passed;
   do not hard-code `PORT` in `.env` for Passenger.

## What I could not verify from here

No cPanel/SSH access: I could not edit the server's `.env`, restart the Node app, or change the
Turnstile widget hostnames. The code changes were verified locally (syntax check, EJS render tests
for contact/home/administrators, boot test confirming the avatar SVG is generated, and the three
`PORT` modes).
