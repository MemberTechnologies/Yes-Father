# RESULT — 5 December 2026 (eleventh issue)

## Prompt (summary)

Backgrounds from `public/uploads/backgrounds/*`; compact layout with no gaps (hero, auth card, all
sections); hero buttons + meta on one line; artistic hero with curved ribbons; palette green /
`#ba0606` / `#03a9fc` / white (yellow → red, add blue); favicon + header brand from
`public/favicon.png`; hero-portrait upload in Website Config that reflects publicly; **AI assistant not
working**; plus the carried-over requirements (centred/justified text, centred buttons, bold “YES
FATHER”, flush page titles, minimal footer, equal-width header brand, nav hover colours, faster
loading, no email verification, optional VIN).

## 1. AI assistant — root cause found and fixed

The seeded/default Gemini model was **`gemini-4-hydrogen`**, which is **not a real model**. Google
returns 400 for it, so every request failed, fell through to the fallbacks/Groq, and — when those also
failed or were not configured — the route returned *“The assistant is temporarily unavailable.”*

Fixes:

| Piece | Detail |
|---|---|
| Real defaults | `DEFAULT_GEMINI_MODEL = 'gemini-2.0-flash'`, fallbacks `gemini-2.0-flash,gemini-1.5-flash`, Groq `llama-3.3-70b-versatile`; the model attribute default, the seeder and the AI-config save fallback all use them |
| `sanitizeModelName()` | rejects `hydrogen` / `gemini-4` / `ultra` (and empty) values coming from `.env` or the DB, substituting the safe default |
| `repairAiModelConfig()` | runs on every boot: rewrites an unsupported stored model, empty fallbacks or empty Groq list, logs `[AI] Replacing unsupported Gemini model "…" with "…"` and saves |
| `probeAiProviders()` | runs at startup **before** the DB connection: lists the models the key can see, states whether the configured primary is among them, logs HTTP errors from the key check, and warns when a provider key is missing |
| **Test AI connection** button | new `POST /admin/ai-config/test` (permission `ai.edit`) performs one real request per provider and flashes the exact outcome, e.g. `Gemini gemini-2.0-flash: OK ("OK")` or `Groq llama-3.3-70b-versatile: FAILED — Groq 401: …` |
| `.env.example` | now documents a valid model and the `# … → Test AI connection` workflow |

> On the server, after deploying: open **Admin → AI Assistant → Test AI connection**. If Gemini
> reports an error, the message now names the exact cause (bad key, model not available, quota…). If
> your `.env` still contains `GEMINI_PRIMARY_MODEL=gemini-4-hydrogen` it is ignored, but you should
> update it to `gemini-2.0-flash`.

## 2. Palette: green · #ba0606 · #03a9fc · white

* `--gold-*` tokens now map to red (`#ba0606` / `#d92c1f` / `#fdeaea`), and new `--red-*` / `--blue-*`
  tokens were added — so every existing rule that used “gold” renders red.
* Blue `#03a9fc` is used for the hero accents (strong text, meta values, focus rings, eyebrow chips)
  where it balances the green/red.
* **Zero `#f0b429` / `#f7c948` / `#fef5db` remain** — every layout (public, public login, admin
  header, admin login, admin sidebar, report charts) was purged and verified.
* Nav hover/active keep the accent colour, which is now red (the requested “yellow” accent, re-coloured
  per “change all the yellow colours to red”).

## 3. Backgrounds, ribbons and compact hero

* `.hero` and `.page-hero` use `desktop-hero-background.jpg` and switch to `mobile-hero-background.jpg`
  below 820 px, each under a translucent green→blue/red gradient so content stays readable.
* `.auth-card__side` uses `side-background.jpg` with a green→blue overlay, **centred content** and
  condensed spacing.
* Curved ribbons: `.hero::before` / `.hero::after` are rotated, border-topped ellipses with blue/red
  radial gradients — pure CSS, no extra requests.
* Hero spacing: `padding:1.1rem 0 1.3rem`, `.hero__title{margin:0}`, subtitle/lede/actions/meta have
  zero vertical gaps; `main{padding-top:0}` and the page hero starts flush under the header.
* `.hero__actions` and `.hero__meta` are `flex-wrap:nowrap` with `flex:1 1 0` children and clamped
  font sizes, so **all buttons and all meta items stay on one line at every width**.
* Global rhythm tightened (sections 1.4rem, cards 1rem, form groups .55rem, grids .7rem), headings
  centred, body copy justified, all button labels centred.

## 4. Favicon and header brand image

* `public/favicon.png` (192×192) is generated from the brand SVG and committed, so the file exists in
  the repository.
* Both layouts link it: `<link rel="icon" type="image/png" href="/favicon.png">` + `apple-touch-icon`,
  with `favicon.svg` kept as an alternate icon.
* The header logo, the admin sidebar logo and the auth-card logo now use the same `/favicon.png` image
  (the inline yellow SVG badge is gone). The nav script hides the image gracefully if it is ever
  missing, so the header never shows a broken icon.

## 5. Hero portrait upload (Website Configuration)

* New setting **`hero_portrait`** (group `appearance`) in `DEFAULT_SITE_SETTINGS`.
* The Website Config tab has a dedicated **Hero portrait** card with a preview and an upload form
  (`POST /admin/site-config/portrait`, multipart, images only, CSRF validated after parsing — the route
  is registered in `MULTIPART_UPLOAD_ROUTES`).
* Uploading stores the file in `public/uploads/content/`, deletes the previous portrait, saves the
  setting, **invalidates the settings cache** and logs `[SETTINGS] Hero portrait updated`.
* The home hero renders `<img src="<%= site.hero_portrait %>" … fetchpriority="high">` when set, and
  falls back to the “portrait pending” artwork otherwise.
* Because every Website Config value flows through `res.locals.site` (built in the previous release),
  saving the tagline, contact details or social links still updates the public pages immediately.

## 6. Previously requested items kept intact

Simple two-line footer, equal-width gradient “Yes Father” wordmark vs “Gov. H.I. Alia 2027–2031”,
bold nav links with accent hover/active, very bold “YES FATHER” hero wordmark, flush page titles,
centred/justified text, centred buttons, active-user registration without email verification (email is
still sent), optional VIN field, gzip compression + long-lived static caching, and the media
attachments for news/manifesto/scorecard/events — all untouched by this change.

## 7. Verification performed

| Check | Result |
|---|---|
| `node --check app.js`, NUL scan | OK / 0 |
| No `#f0b429`/`#f7c948`/`#fef5db` anywhere in `views/` | PASS |
| `--red-500:#ba0606` and `--blue-500:#03a9fc` present | PASS |
| Hero CSS: desktop + mobile backgrounds, `.hero::before`, `flex-wrap:nowrap`, portrait image, `fetchpriority` | PASS |
| `/favicon.png` used as icon **and** brand logo | PASS |
| Auth card: `side-background.jpg` + centred | PASS |
| Public login, admin login, home, site-config, ai-config all render | PASS |
| Website Config portrait uploader (multipart, correct action) | PASS |
| AI config “Test AI connection” button present | PASS |
| `app.js` has no `gemini-4-hydrogen` default; contains `DEFAULT_GEMINI_MODEL`, `repairAiModelConfig`, `probeAiProviders`, `sanitizeModelName` | PASS |
| Allow-list accepts `/admin/site-config/portrait`, rejects `/admin/site-config` | PASS |
| App boots (reaches DB connection on this PC which has no MySQL) | PASS |

## 8. Deploy checklist

```bash
cd ~/yes-father
git pull origin main
# Restart the Node app in cPanel → Setup Node.js App
```

Then, on the server:

1. Upload the artwork to `public/uploads/backgrounds/`:
   `desktop-hero-background.jpg`, `mobile-hero-background.jpg`, `side-background.jpg`.
2. Upload your brand icon to `public/favicon.png` if you want to replace the generated one.
3. Admin → **Website Config** → upload the **Hero portrait**, adjust the tagline/contacts if needed →
   *Save all settings*.
4. Admin → **AI Assistant** → **Test AI connection**. Expect
   `Gemini gemini-2.0-flash: OK ("OK")` (or a precise error). Also update
   `GEMINI_PRIMARY_MODEL=gemini-2.0-flash` in `.env` (a stale `gemini-4-hydrogen` value is ignored).
5. Hard-refresh the browser (CSS changed) — the new palette, artwork, ribbons and compact layout
   appear immediately.

No `npm install` is required: no dependencies were added.
