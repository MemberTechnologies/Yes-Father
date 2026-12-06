# Home hero spacing, centred credit and the manifesto sector restructure

Date: 2026-12-06 · Revision `2026-12-06-r16`

## 1. Home hero on mobile

| Request | Implementation |
|---|---|
| no space between `hero__lede`, `hero__actions`, `hero__meta` | the home page’s own rules (2 rem / 2.5 rem margins, applied *after* the shared stylesheet) were replaced with tight defaults, plus a `@media(max-width:820px)` block: lede `margin:0 0 .18rem`, actions `margin:0 0 .22rem`, meta `margin:0;padding:.2rem 0 0` — the three blocks now sit ~0.2 rem apart |
| “2023–2027” and “2027–2031” always on one horizontal line | `.hero__meta{flex-wrap:nowrap}` and `white-space:nowrap` on both the bold label and its caption, at every breakpoint; the row is centred |
| remove “Benue State / Federal Republic of Nigeria” | the third `.hero__meta-item` was deleted from `views/public/home.ejs` (two items remain) |
| hero-credit centred on desktop | `.hero__content > .hero-credit--inline{ margin:.75rem auto 0; align-items:center; text-align:center }` — it stays immediately below the copy, now horizontally centred |

## 2. Manifesto sectors as the single source of truth

**Seeding.** New `seedDefaultManifestoSectors()` (called from `runSeeders()`) inserts the six pillars the
home page used to hard-code, with `findOrCreate` by slug so nothing the admin edits is overwritten:

| Order | Slug | Card |
|---|---|---|
| 1 | `agriculture-food-security` | 🌾 Agriculture & Food Security |
| 2 | `education` | 📚 Education |
| 3 | `healthcare` | 🏥 Healthcare |
| 4 | `infrastructure` | 🛣️ Infrastructure |
| 5 | `security` | 🛡️ Security |
| 6 | `youth-jobs` | 💼 Youth & Jobs |

Each row carries name, icon, summary, full rich-text content (intro + “Commitments” bullet list + scorecard
note), sort order and `isPublished = true`. Log line: `[SEED] Manifesto sectors ready (n new, m existing).`

**Home page.** The pillars section is now rendered from the published sectors (max 6): image → name →
summary → “Read sector →”, linking to `/manifesto/<slug>`. Cards with an uploaded `imagePath` show the photo;
until then a flag-coloured panel displays the sector icon, so the grid never looks broken.

**Manifesto page (`/manifesto`).** New two-column layout: a dark **aside with tabs for every sector**
(sticky on desktop, horizontally scrollable strip below 900 px, active tab in the campaign red) beside a grid
of sector cards. Each card keeps the legacy `id="sector-<slug>"` anchor.

**Sector detail page (`/manifesto/<slug>`).** New `views/public/manifesto-sector.ejs`: hero with the sector
name + summary, feature image, the complete rich-text content, the same tab aside with `aria-current="page"`
on the active tab, previous/next navigation, a contact CTA, and a **404** (via the standard error view) for
unknown or unpublished slugs. The AI assistant’s manifesto citations now point at these pages.

**Admin.** `views/admin/manifesto-manager.ejs` had two malformed `<div class="form-group">` nests (the
summary group swallowed the image group) — fixed in both the create and edit forms — and the sector list now
states that these records drive the home cards and links to the public manifesto.

## 3. Verification

`npm test` → **30/30 pass** (~16 s) against Laragon MySQL 8.4.3 + Mailpit 1.22.3. New/updated checks:

| Check | What it proves |
|---|---|
| `home hero: two meta items on one line, no Benue item, tight mobile spacing` | exactly two meta items, both dates present, no “Federal Republic of Nigeria”, `white-space:nowrap` + `flex-wrap:nowrap`, the three mobile margins, and the centred credit rule |
| `the home pillars are the seeded manifesto sectors, with images and detail links` | all six slugs exist in `manifesto_sectors`, every card links to `/manifesto/<slug>`, and each card renders an image or the flag fallback |
| `the manifesto page has the sector tab aside and cards` | `manifesto-nav`, the tab list, `/manifesto/education` links, sector cards and the preserved `#sector-education` anchor |
| `a sector detail page shows the full content, tabs, pager and 404s correctly` | 200 with `<h1>Education</h1>` + “Commitments”, the aside with `aria-current="page"`, the pager, and **404** for `/manifesto/does-not-exist` |
| `admin sign-in works with the seeded super administrator` (extended) | `/admin/manifesto` returns 200 with the sector editor rows |

Live checks against a booted instance: home → 6 cards linking to `/manifesto/<slug>`, no Benue item; manifesto →
tab aside + cards; `/manifesto/education` → 200 with content and the active tab; `/manifesto/nope` → 404.
`node --check app.js` and every touched EJS template compile.

## 4. Deploy

1. `bash scripts/safe-pull.sh` → restart the app → `/healthz` shows `2026-12-06-r16`.
2. On boot the six sectors are inserted once; the log line confirms it. Nothing is overwritten, so later admin
   edits (copy, order, publish state, images) survive every restart.
3. Optional but recommended: in **Admin → Manifesto**, upload a feature image per sector — it then appears on
   the home card, the manifesto card and the sector page instead of the flag-coloured icon panel.

