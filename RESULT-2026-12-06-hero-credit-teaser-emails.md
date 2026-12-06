# Hero credit, slide captions, teaser sizing and the new transactional e-mails

Date: 2026-12-06 · Revision `2026-12-06-r15`

## 1. Hero credit: placement, weight, panel and link

| Requirement | Implementation |
|---|---|
| home: immediately below `hero__content` | the partial now accepts `{ inline: true }`; the home hero includes it as the **last child of `.hero__content`**, so it lands directly under the copy and the 2023–2027 meta row |
| page heroes unchanged | they keep the pinned variant (`position:absolute;bottom:.7rem`) with `:is(.hero,.page-hero):has(> .hero-credit){padding-bottom:5.2rem}`, so nothing above it moves |
| bigger and bolder | “Powered By:” `.95rem/700`, **Member Technologies** `1.15rem/900`, phone **`1.3rem/900`** (was `.7rem/.85rem`) |
| stylish transparent container, red border | `background:rgba(4,26,18,.42)` + `backdrop-filter:blur(7px)`, `border:2px solid var(--red-500)`, radius 16 px, deep shadow |
| desktop larger than mobile | `@media(max-width:640px)` steps down to `.76rem` / `.95rem` / `1.02rem`, radius 13 px, tighter padding — still bold and bordered |
| “Member Technologies” + link | `<a href="https://membertechnologies.com.ng" target="_blank" rel="noopener noreferrer">` with a red underline that turns white on hover; white focus ring for keyboard users |

## 2. Hero slide caption in a box

`.hero-slide__caption` is no longer a bottom gradient: it is a rounded panel inset by `.6rem`
(`background:rgba(4,22,16,.8)`, `backdrop-filter:blur(6px)`, subtle white border, **red left accent**,
shadow), with `strong` at `1rem/800` and the secondary line at `.82rem`. Text now reads clearly on any slide,
light or dark.

## 3. Scorecard teaser: normal-size thumbnails

- `.teaser-fold` is now `width:100%; max-width:640px` (was `420px`), and `.teaser-fold__stack` uses
  `aspect-ratio:16/10; min-height:300px` (mobile `4/3`, 250 px), so the flipping card is a proper hero-sized
  panel instead of a thumbnail.
- Captions inside the slide grew to `1.1rem` / `.86rem`.
- `.scorecard-teaser__inner` is an even `minmax(0,1fr) minmax(0,1fr)` grid with a 3 rem gap, giving the
  preview a full half of the section.
- **Empty state rebuilt:** with nothing ticked the page no longer renders the tiny decorative book; it renders
  a full-size `.teaser-empty` panel (stamp, headline, explanation, “Open the Scorecard” button). The dead
  `.book-preview*` CSS was deleted.

## 4. Transactional e-mail templates

`seedDefaultEmailTemplates()` now seeds **ten** templates (idempotent `findOrCreate`, editable in
**Admin → Email Settings**):

| Key | Trigger |
|---|---|
| `verify_email` | registration confirmation link (existing) |
| `welcome_supporter` | **new** — signup welcome |
| `login_notice` | **new** — successful supporter sign-in (time in GMT+1, IP) |
| `failed_login_alert` | **new** — wrong password for a supporter **or** an administrator |
| `reset_password` | forgot-password link (existing) |
| `password_changed` | **new** — password reset, account password change, admin password change |
| `event_published` | **new** — event published (created published or toggled on) → every active supporter |
| `contact_acknowledgement`, `admin_new_contact`, `contact_reply` | contact form (existing) |

Helpers added in `app.js`:

- `campaignTime()` — `Intl.DateTimeFormat` with `timeZone:'Africa/Lagos'` for every timestamp in an e-mail.
- `mailVariables()` — shared `appUrl`, `loginUrl`, `resetUrl`, `supportEmail`.
- `announceEventToUsers(event)` — background loop over `users.isActive` (max 2 000), overlap-guarded,
  logs `[EMAIL] Event "…" announced to n/m supporter(s)`.
- `warnAboutSmtpCredentials()` — boot-time warning when a remote `SMTP_HOST` has no credentials.

Sign-in notices are fire-and-forget (a slow mail server can never block or delay a login); failed-login
alerts and welcome mails are awaited so the delivery is deterministic.

## 5. SMTP settings

`.env` now carries the values supplied by the campaign:

```
SMTP_HOST=yes-father.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=            ← required for this host (currently empty)
SMTP_PASSWORD=        ← required for this host (currently empty)
MAIL_FROM_ADDRESS=no-reply@yes-father.com
```

The mailer (`createMailTransport`) only requires `SMTP_HOST`, keeps `auth` only when both credentials are
present (so Mailpit works without them) and still accepts the legacy `SMTP_PASS` alias. **Remote hosts need
credentials** — the app logs `[EMAIL] SMTP_HOST points at a remote server but SMTP_USER/SMTP_PASSWORD are
empty…` at boot while they are missing.

## 6. Tests (all green)

`npm test` → **25/25 pass** (~16 s) against Laragon MySQL 8.4.3 and Mailpit 1.22.3. New/updated checks:

| Check | What it proves |
|---|---|
| `the hero credit line appears on every hero` | “Powered By:”, “Member Technologies”, the `membertechnologies.com.ng` link and the `tel:` link on all seven public pages |
| `home hero places the credit directly below the hero content` | markup order `hero__content → credit(inline) → hero__media`, and page heroes keep the pinned variant |
| `hero credit styling…` | 2 px red border, transparent panel, `font-weight:900`, `1.3rem` phone on desktop and the `.76rem` mobile override |
| `hero slide captions and the scorecard teaser…` | caption panel background, `max-width:640px`, `min-height:300px`, full-size empty panel, no `book-preview` markup |
| `a ticked project renders as a full-size teaser slide` | creates a ticked project, sees `data-teaser-fold` + the slide image + caption on `/`, and the empty panel disappears (cleaned up afterwards) |
| `all transactional e-mail templates are seeded` | all ten template keys exist |
| `signup, sign-in, failed sign-in and a published event all send mail` | registration → `verify_email` **and** `welcome_supporter`; wrong password → `failed_login_alert`; correct password → `login_notice`; admin publishes an event → `event_published` reaches the supporter — every message verified through the Mailpit API, then all test rows deleted |
| `SMTP uses the names the code reads and a coherent secure/port pair` | `SMTP_SECURE=true` must pair with 465/8465 (now true for `yes-father.com:465`) |
| `the local mail monitor (Mailpit) … is reachable` | the suite still has a working mail catcher even though `.env` points at the production server |

The suite spawns `app.js` with `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, `SMTP_SECURE=false` overrides, so it
never contacts `yes-father.com` or sends real mail.

## 7. Deploy

1. `bash scripts/safe-pull.sh` → restart the app → `/healthz` shows `2026-12-06-r15`.
2. On boot the new templates are inserted automatically (`[SEED] Default email templates ready.`).
3. Add `SMTP_USER` / `SMTP_PASSWORD` on the server for `yes-father.com:465` and re-test with
   **Admin → Email Settings → verify**; until then the boot log will warn about missing credentials.
4. The local `.env` stays gitignored; only `app.js`, the views, `tests/`, `README.md`, `.env.example` and this
   note are committed.

