# Laragon setup audit and the new automated test suite

Date: 2026-12-06 · Revision `2026-12-06-r14`

## 1. What was wrong

| Area | Found | Fix |
|---|---|---|
| `package.json` | no `test` script, no test tooling, no tests anywhere | added `npm test` / `npm run test:config` and a 19-check suite on Node's built-in runner (no new dependencies) |
| `.env` → SMTP | defined `SMTP_PASS`, but `createMailTransport()` reads `SMTP_PASSWORD`; `SMTP_USER` was empty, so the transport was always `null` and **no mail was ever sent** | `.env` renamed to `SMTP_PASSWORD`, added `SMTP_SECURE`, `MAIL_FROM_NAME`, `MAIL_FROM_ADDRESS`; the mailer now needs only `SMTP_HOST`, accepts the `SMTP_PASS` alias, and omits `auth` for unauthenticated catchers such as Mailpit |
| `.env` → mail From | `MAIL_FROM_ADDRESS` missing → `From: "Yes Father Campaign" <>` | added (`no-reply@yes-father.test`) plus a fallback in `sendTemplatedEmail()` |
| `.env` → NODE_ENV | `production` with `http://localhost` marks the session cookie `Secure`, so login/CSRF silently failed | `development` for the Laragon box |
| `.env` → APP_URL | `https://yes-father.com` (production) | `http://localhost:3000`; absolute AI citations and e-mails now point locally |
| `.env` → MySQL | user `membertech_yes-father_user` and database `membertech_yes-father_db` did not exist | database created (utf8mb4) and credentials switched to Laragon's `root` (empty password) |
| `.env` → secrets | `SESSION_SECRET` and `SUPER_ADMIN_PASSWORD` were placeholders | generated 64-hex session secret and a real dev admin password |
| `.env` → uploads/limits | `UPLOAD_MAX_SIZE_MB=25` (docs/UI say 100), `COMMENT_RATE_LIMIT_MAX` missing | set to 100 and added 20 |
| Turnstile | real keys + `turnstile_enabled=true` cannot render on `localhost`, blocking login/contact | setting set to `false` in the local database (production keeps it `true`) |
| `.env.example` | already correct, but silent about Mailpit | added a commented local block |

## 2. The new suite

`tests/helpers.js` — `.env` loading, MySQL pool helpers, a cookie-aware HTTP client with CSRF extraction,
a server spawner (port 3100, empty `TURNSTILE_*`, waits for `/healthz`, kills on teardown) and Mailpit
helpers (purge + poll for a recipient).

`tests/config.test.js` (10 checks, no server): package.json scripts/dependencies, required `.env` keys,
the `SMTP_PASSWORD`-not-`SMTP_PASS` regression, from-address/session-secret validity, `APP_URL`/`NODE_ENV`
sanity, MySQL connectivity, full schema (27 tables incl. `scorecard_project_comments` and both
`show_on_teaser` columns), seeded super admin, Mailpit SMTP `verify()` and the Mailpit HTTP API.

`tests/app.test.js` (9 checks, live server): `/healthz` (revision matches `app.js`, `database: connected`),
all nine public pages, the hero credit on every hero, `yf-msg__meta` gone + `yf-msg__time`/`Africa/Lagos`
present, `/admin` redirects to login, `/api/ai/chat` validation, contact form (invalid e-mail rejected →
valid submission stored → acknowledgement found in Mailpit), scorecard comment thread (post → visible →
hidden), admin sign-in reaching `/admin`.

All test rows are deleted afterwards; the suite is repeatable within the same hour because each run boots
a fresh process (and therefore a fresh rate-limit store).

## 3. Results

```
tests 19   pass 19   fail 0   duration ~14s
```

- Laragon MySQL 8.4.3 — schema created from scratch (27 tables), seeders ran, `/healthz` → `database: connected`.
- Mailpit 1.22.3 — SMTP 1025 accepted the transport and the contact acknowledgement was found through
  `GET /api/v1/messages`.
- Gemini probe at boot: *“Gemini reachable — 50 models visible; configured primary `gemini-4-hydrogen` is
  available.”*
- `npm audit --omit=dev`: 10 advisories, all requiring semver-major upgrades — documented in the README
  instead of forcing risky bumps.

## 4. Deploy notes

`.env` is gitignored and now holds **local** values — never copy it to the server. The server keeps
`NODE_ENV=production`, `APP_URL=https://yes-father.com`, its own MySQL user and real SMTP credentials, and
`turnstile_enabled=true`. Only `app.js` (mailer), `package.json` (test scripts), `tests/`, `.env.example`
and `README.md` are part of this commit.
