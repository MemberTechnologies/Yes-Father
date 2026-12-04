# RESULT — 4 December 2026 (eighth issue)

## Prompt

> "In the Yes Fada AI tab, when I tried to save AI configuration after editing, I got the error: `POST https://wmca.online/admin/ai-config 403 (Forbidden)`" + `stderr.log` showing
> `EBADCSRFTOKEN: invalid csrf token` and then
> `ReferenceError: …/views/partials/public-header.ejs:7 … APP_NAME is not defined`.

## Two separate bugs

### Bug 1 — multipart forms could never pass CSRF

`views/admin/ai-config.ejs` submits with `enctype="multipart/form-data"` (it has an icon upload).
`express.urlencoded()` / `express.json()` **do not parse multipart bodies** — that is multer's job,
and multer only ran *inside the route*, long after the global CSRF middleware. So at validation time
`req.body` was `{}`, the hidden `_csrf` field did not exist yet, and csurf rejected the request:

```
[ERROR] Unhandled request error {"message":"invalid csrf token","code":"EBADCSRFTOKEN","status":403,
        "method":"POST","url":"/admin/ai-config","adminId":1}
```

Ordinary urlencoded forms (news, events, live streams…) worked because `express.urlencoded()` had
already populated `req.body` before the check.

**The same latent bug affected every other multipart form** — Media Library upload
(`POST /admin/media`), Scorecard page upload (`POST /admin/scorecard/:id/page`) and the administrator
profile/avatar form (`POST /admin/profile`). All four are fixed now.

### Fix — validate CSRF *after* the uploader, with a bypass guard

```js
const MULTIPART_UPLOAD_ROUTES = [
  /^\/admin\/media$/, /^\/admin\/scorecard\/\d+\/page$/, /^\/admin\/ai-config$/, /^\/admin\/profile$/,
];

app.use((req, res, next) => {
  … exemptions …
  if (req.is('multipart/form-data')) {
    if (!MULTIPART_UPLOAD_ROUTES.some((p) => p.test(req.path))) {
      console.warn('[SECURITY] Rejected a multipart request to a non-upload endpoint.', …);
      return res.status(415).type('text/plain').send('Unsupported media type: …');
    }
    return next();                     // checked by csrfAfterUpload, after multer
  }
  return csrfProtection(req, res, next);
});

function csrfAfterUpload(req, res, next) {   // runs AFTER the uploader
  return csrfProtection(req, res, (err) => {
    if (!err) return next();
    /* delete any file that was already written, then fall through to the error page */
    …
    return next(err);
  });
}
```

* Each of the four routes now reads `…, upload.single('…'), csrfAfterUpload, async (req, res) => {…}`.
* The allow-list closes the obvious bypass ("just send `Content-Type: multipart/form-data` to a
  non-upload route to skip CSRF") — anything else gets `415`.
* If the token is bad, the file that multer already wrote to disk is deleted and a
  `[SECURITY] Multipart request rejected by CSRF — uploaded file(s) removed.` line is logged.

### Bug 2 — the error page itself crashed, hiding the real answer

`res.locals` (`APP_NAME`, `currentPath`, `csrfToken`, `flash`, `currentUser`, `aiConfig`) was set in a
middleware **after** the CSRF check. When CSRF rejected the POST, the error handler tried to render
`errors/500`, which includes `partials/public-header` → `APP_NAME is not defined` → the error page
threw as well. That is why the browser only got a bare 403 with no explanation.

Fixes:

1. **Early defaults** — a middleware right after `session`/`flash` (before CSRF) seeds
   `APP_NAME`, `APP_URL`, `currentPath`, `csrfToken: ''`, empty `flash`, `currentAdmin/currentUser:
   null` and a default `aiConfig`. `app.locals.APP_NAME/APP_URL` are set too, so *any* render has them.
2. **`renderErrorSafely()`** — every error response is rendered through it; if the view itself fails
   it logs `[ERROR] The error page itself failed to render: …` and answers plain text instead of an
   empty 500. Used for 404, 403 (CSRF), 400 (upload) and 500.
3. `res.headersSent` is now respected before writing an error response.

The CSRF page also reads better now: *"Your form session expired. Please go back, reload the page and
try again."*

## Verified

| Check | Result |
|---|---|
| `node --check app.js` | OK (the file had been corrupted with NUL bytes during an interrupted edit; it was restored from `1cce520` and the fixes re-applied — 0 NUL bytes, 96 em dashes intact) |
| Allow-list accepts `/admin/media`, `/admin/ai-config`, `/admin/profile`, `/admin/scorecard/12/page` | PASS |
| Allow-list rejects `/admin/users`, `/admin/news`, `/login`, `/admin/scorecard/12`, `/admin/ai-config/x` | PASS (no content-type bypass) |
| `errors/500.ejs` renders with **only** the default locals (the exact crash case) | PASS — 36 KB page |
| `errors/404.ejs` renders with the default locals | PASS |
| App boots | reaches DB connection (no MySQL on this machine), no middleware errors |

## Deploy

```bash
git pull origin main
# Restart the app in cPanel → Setup Node.js App
```
Then re-save the Yes Fada AI tab, plus Media uploads, Scorecard page uploads and the admin avatar —
all four previously failed the same way.
