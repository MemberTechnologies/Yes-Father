# RESULT — 2026-12-06 — Page-scoped search, delete guards, branded mail, split names, avatars

Revision: **`2026-12-06-r21`** · Test suite: **50/50 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## What was asked

1. Search suggestions must only come from the page where the search is made.
2. Ask for confirmation before deleting anything, anywhere on the site.
3. Redesign the e-mail templates: styled header (favicon + title) and footer, well-styled **centred** action
   buttons, welcome subject `Welcome to the "Yes, Father" Movement, <name>`, and **complete deep links**
   (never a bare domain).
4. Use `campaign@yes-father.com` in the welcome mail and similar human messages; `no-reply@` only for
   automated sending.
5. Register page: **First name / Middle name / Surname**; gender with only **Male** and **Female**.
6. Profile page: upload a profile picture by clicking the avatar.

## 1. Page-scoped suggestions

- `GET /api/search/suggest` now requires `scope` (`manifesto`, `leadership`, `scorecard`, `media`, `about`).
  Only that one source is queried; a missing/unknown scope returns `[]`. Each page's input declares
  `data-suggest-scope` (the script also derives it from the URL), the fetch sends `&scope=`, and the cache key
  is `scope|query`.

## 2. Delete confirmations

- Every admin delete form carries `onsubmit="return confirm(…)"` (the hero-slide form was the one missing it).
- `views/partials/admin-footer.ejs` adds a safety net that binds a confirmation dialog to any
  `form[action$="/delete"]` without its own handler.
- A test scans `views/admin/*.ejs` and fails if a delete form has no prompt.

## 3–4. Branded e-mail templates

- New shared layout helpers in `app.js`: `emailTemplate()` (table-based, inline styles only),
  `emailButton()` (centred, rounded, danger variant) and `emailPanel()` (callout).
  - **Header:** `{{appUrl}}/favicon.png` + **Yes, Father** + “Campaign 2027–2031” on the flag-green band.
  - **Footer:** campaign organisation, Government House Makurdi, deep links (Manifesto · Scorecard ·
    Leadership · Media · Contact) and the monitored campaign mailbox.
- All ten templates rebuilt with absolute deep links and plain-text alternatives. Welcome subject is exactly
  `Welcome to the "Yes, Father" Movement, {{fullName}}` (enforced by `forceSubject`).
- `mailVariables()` now exposes `registerUrl`, `accountUrl`, `aboutUrl`, `manifestoUrl`, `scorecardUrl`,
  `leadershipUrl`, `mediaUrl`, `contactUrl`, `eventsUrl`, `adminContactUrl` and `campaignEmail`;
  `sendTemplatedEmail()` merges them into every send, so no template can render a relative link, and adds
  `Reply-To: campaign@yes-father.com` for human-facing mail (verification/reset stay pure automation).
  `supportEmail` now aliases the campaign mailbox so no template exposes `no-reply@`.
- `updateEmailTemplates()` → `upgradeEmailTemplates()`: existing rows without the `<!--yf-email-v2-->` marker
  are re-skinned on boot (`[SEED] Branded e-mail layout applied to n template(s).`); later admin edits survive.
- `CAMPAIGN_EMAIL` (default `campaign@yes-father.com`) documented in `.env.example`. `APP_URL` is normalised
  (trailing slashes stripped) so every link is built cleanly.

## 5. Registration names and gender

- The single “Full name” input became **First name\*** / **Middle name** / **Surname\***; the route joins them
  into `full_name` and still accepts a legacy `fullName` post. Gender offers only **Male** / **Female**
  (placeholder “Select gender”), stored as `male`/`female` or `NULL`; the account page keeps a legacy option
  only when a supporter already saved “Other / Prefer not to say”.

## 6. Profile picture

- `users.avatar_path` (model + boot migration). On `/account` the 96 px avatar is a `<label>` for a hidden
  file input: picking a photo uploads it immediately via `POST /account/avatar` (`avatarUpload` →
  `public/uploads/avatars`, square 320 px WebP thumbnail via sharp), and **Remove photo** deletes the files.
- Fixed a latent bug found while testing: avatar uploads never set `req.uploadTarget = 'avatar'`, so files were
  written to `uploads/media` while `/uploads/avatars/…` was stored. `avatarUpload()` now fixes this for the
  supporter **and** administrator profile forms.

## Verification

- `npm test` → **50/50**, including: scoped suggestions (manifesto result, media returns `[]`, no scope returns
  `[]`), branded-template DB assertions (marker, logo, footer, campaign mailbox, no relative links, no
  `no-reply@`, centred button), exact welcome subject, register fields + two gender options, delete-form scan,
  and the avatar upload/removal round-trip against the real filesystem.
- Live check: `email_templates` rows carry `<!--yf-email-v2-->`, the welcome subject, and
  `users.avatar_path` exists.

## Deploy

`bash scripts/safe-pull.sh`, restart the app in cPanel, confirm `/healthz` → `2026-12-06-r21`. Optional: set
`CAMPAIGN_EMAIL` in the server `.env` if the monitored mailbox differs, and keep `MAIL_FROM_ADDRESS` on
`no-reply@yes-father.com`.
