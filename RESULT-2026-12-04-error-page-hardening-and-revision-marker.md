# RESULT — 4 December 2026 (ninth issue)

## Prompt

> "Form submission still fails." + `stderr.log` showing once more
> `ReferenceError: …/views/errors/500.ejs:1 … public-header.ejs:7 … APP_NAME is not defined`.

## What the new log tells us

The stack trace renders `errors/500` **directly** — there is no
`[ERROR] The error page itself failed to render: …` line, which the previous build
(`a11e759`) always logs when a page render fails. Together with the fact that the trace still goes
through the *old* template shape, this means **the running process is still the older code**: on
cPanel/LiteSpeed, `git pull` alone does not reload the app — it must be **Restarted** in
*Setup Node.js App*, and Passenger caches compiled EJS templates.

That said, relying on "did you restart?" is not good enough, so this release makes the failure mode
**impossible** and makes the deployed build **verifiable**.

## Comprehensive hardening applied

### 1. Error pages are now completely standalone

`views/errors/500.ejs` and `views/errors/404.ejs` were rewritten as self-contained documents:

* **no `include()` of any partial** (no header, nav, footer, chat widgets),
* **no shared CSS variables** — literal colours inside their own `<style>`,
* **no dependency on request locals** — every value uses `typeof` with a fallback
  (`APP_NAME`, `title`, `message`, `code`, `error`),
* so they render even when session, CSRF, `res.locals` or the layout are broken.

Verified: **both pages render with an empty locals object `{}`.**

### 2. `DEFAULT_VIEW_LOCALS` — one source of truth for every render

```js
const DEFAULT_VIEW_LOCALS = {
  APP_NAME, APP_URL, APP_REVISION, currentPath: '/', csrfToken: '',
  flash: { success: [], error: [], info: [] }, currentAdmin: null, currentUser: null,
  aiConfig: { assistantName: 'Yes Fada', … },
};
Object.assign(app.locals, DEFAULT_VIEW_LOCALS);          // every res.render()
app.use((req, res, next) => {                            // before CSRF
  Object.assign(res.locals, DEFAULT_VIEW_LOCALS, { currentPath: req.path, flash: {…}, aiConfig: {…} });
  next();
});
```

`app.locals` is merged into **every** `res.render()` (including error pages), and the early middleware
covers anything rendered between `session` and the main locals middleware. Fresh `flash`/`aiConfig`
objects are created per request, so no mutable state is shared.

### 3. `renderErrorSafely()` — a render failure can no longer hide the error

* Renders the error view with a **callback**, so a template failure is caught instead of propagating;
* logs `[ERROR] The error page itself failed to render: …`;
* falls back to a **plain-text** body (`403 — …`, `500 — …`) as the last resort;
* respects `res.headersSent`;
* passes `code` (`403`/`400`/`500`) so the page shows the right number.

### 4. Defensive header

`views/partials/public-header.ejs` now starts with
`<% var APP_NAME = (typeof APP_NAME !== 'undefined' && APP_NAME) ? APP_NAME : 'Yes Father'; %>`,
so even a page rendered without locals can never throw `APP_NAME is not defined`.

### 5. The deployed build is now verifiable (new)

```js
const APP_REVISION = process.env.APP_REVISION || '2026-12-04-r9';
```
* logged at startup: `[STARTUP] Booting application {"app":…,"revision":"2026-12-04-r9",…}`
* returned by `/healthz`: `{"status":"ok","revision":"2026-12-04-r9","database":"connected",…}`
* available to templates as `APP_REVISION` (also overridable via the env var).

**After deploying, `/healthz` must show `2026-12-04-r9`.** If it shows anything else (or 404), the
new code is not running yet — restart the Node app.

### 6. (carried over) multipart CSRF fix

`upload.single(...)` runs before `csrfAfterUpload` on `/admin/ai-config`, `/admin/media`,
`/admin/scorecard/:id/page` and `/admin/profile`; multipart on any other path is rejected with 415.

## Verification performed

| Check | Result |
|---|---|
| `node --check app.js`, NUL-byte scan | OK / 0 |
| `errors/500.ejs` rendered with **`{}`** (zero locals) | PASS — fallback message + `Yes Father` |
| `errors/404.ejs` rendered with **`{}`** | PASS |
| `errors/500.ejs` with `code`/`message`/`error` (dev detail) | PASS — shows 403 + `invalid csrf token` |
| Error templates contain no `include(` | PASS |
| `home.ejs` still renders normally (header guard safe) | PASS |
| **End-to-end**: real Express app, route throws `EBADCSRFTOKEN`, **no locals set** | **PASS — 403 page, 2 443 bytes** (previously: crash) |
| **End-to-end**: generic `Error` | PASS — 500 page, 2 420 bytes |
| App boots and logs `"revision":"2026-12-04-r9"` | PASS |

## Deploy checklist

```bash
cd ~/yes-father
git pull origin main            # code must be at commit for r9
# cPanel → Setup Node.js App → RESTART  (required: Passenger caches modules/templates)
```

Then verify:

1. `https://wmca.online/healthz` → `"revision": "2026-12-04-r9"`.
2. `stderr.log` first line contains `"revision":"2026-12-04-r9"`.
3. Save the Yes Fada AI tab again — it should succeed (flash: *AI configuration updated.*).

If anything still fails, `stderr.log` will now contain the **real** reason (`[ERROR] Unhandled request
error {…}`) plus either the rendered 403/500 page or
`[ERROR] The error page itself failed to render: …` — never a bare `APP_NAME is not defined`.
