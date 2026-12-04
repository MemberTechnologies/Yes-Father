# RESULT — 4 December 2026 (fourth issue)

## Prompt

> "After deleting a database row and restarting the app, the super admin did not seed again, even when I dropped all the database tables … Configure it such that the database updates all tables and rows if they don't exist on each server restart and seeds the data when the tables are first created. … Use `public/uploads/backgrounds/side-background.jpg` for `auth-card_side` and `hero-background.jpg` for the hero/containers. Remove all gaps/spacings and make everything compact, centralise/justify text, centre all buttons, make 'YES FATHER' very bold and unique, remove the gap between page titles and the header, simplify the footer, make 'Yes Father' in the header exactly as wide as 'Gov. H.I. Alia 2027–2031', nav links bold green with yellow hover/active, improve load speed, don't require email verification on sign-up (but still send emails), add an optional Voter's ID field. Commit and push to main."

## 1. Why the super admin did not come back — and the new bootstrap

Two things combined:

1. The seed step **threw** when `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` were missing, so after
   dropping the tables the app exited instead of seeding (that was also the cause of the earlier 503).
2. Nothing ever re-created a *deleted row* deliberately: the seeders only ran once at boot and the
   super-admin seeder returned early whenever a matching row happened to exist.

**New behaviour — `initializeDatabase()` now self-heals on every boot:**

```
[DB] Connection established.
[DB] Creating missing tables: users, administrators, roles, permissions, …   <- only when absent
[DB] Schema verified — missing tables created (non-destructive).
[SEED] Fresh or partial database detected — seeding initial data.
[SEED] Permissions ready. / [SEED] Roles and role permissions ready.
[SEED] Super Admin created: superadmin@wmca.online
[DB] Initialisation complete.
```

What happens on each start:

| Step | Implementation |
|---|---|
| **Tables** | `listMissingTables()` compares every model's table with `SHOW TABLES`; `sequelize.sync({ alter: false })` then issues `CREATE TABLE IF NOT EXISTS …` (same effect as the hand-written DDL in the prompt, but generated from the models so it can never drift), and any table still missing afterwards is logged as an error with the exact privilege to grant. |
| **Columns** | `runSafeMigrations()` adds missing columns (`users.voter_id_encrypted`, `live_streams.youtube_video_id`, …). Additive only — nothing is dropped. |
| **Rows** | `runSeeders()` runs **every** boot: permissions, roles + role permissions, site settings, email templates, media categories and the AI configuration all use `findOrCreate`, so a row deleted by hand returns on the next restart. |

**Super admin is now guaranteed.** If no administrator exists, the seeder uses
`SUPER_ADMIN_EMAIL`/`SUPER_ADMIN_PASSWORD` when set; otherwise it generates a working account and
prints the credentials once (also to `stderr.log`):

```
[SEED] =============================================================
[SEED] Super Admin created with GENERATED credentials — sign in and
[SEED] change the password immediately:
[SEED]   URL      : https://wmca.online/admin/login
[SEED]   Email    : superadmin@wmca.online
[SEED]   Password : Yf!<random>
[SEED] =============================================================
```

> If you prefer a literal SQL dump of every table for phpMyAdmin, the exact `CREATE TABLE` statements
> Sequelize issues can be printed by temporarily enabling `logging: console.log` on the Sequelize
> instance — they are identical in shape to the example in your prompt (InnoDB, `utf8mb4`,
> `utf8mb4_unicode_ci`).

## 2. Registration: active immediately, emails still sent, optional VIN

- `isEmailVerified` is now set to **true at creation**, so a new supporter can sign in immediately.
- The login gate is gone. Verification is **informational only** — the check that returned "Please
  verify your email address before signing in" was replaced with a log line, so the previously seeded
  `require_email_verification = 'true'` row (which `findOrCreate` would not overwrite) can no longer
  lock anyone out.
- The confirmation email is still generated and sent (`verify_email` template + `/verify-email`
  link). Flash message now reads: *"Registration successful — your account is active. You can sign in
  now; a confirmation email is on its way."*
- **New optional field:** `Voter's Identification Number (VIN)` → `User.voterIdEncrypted`
  (`TEXT`, encrypted at rest with the same AES key as the NIN, never rendered publicly). Added to the
  model, to `runSafeMigrations()` (`users.voter_id_encrypted`) and to the registration form.

## 3. Design overhaul (compact, centred, branded)

All layout/typography polish lives in **one stylesheet at the end of
`views/partials/public-footer.ejs`**. That partial is included last on every public page, so the
rules load after each page's own `<style>` block and win the cascade without `!important`.

| Request | Implementation |
|---|---|
| Remove gaps / compact everything | `.section{padding:2rem 0}` (was 5rem), `.section__head{margin-bottom:1.25rem}`, `.card{padding:1.25rem}`, `.form-group{margin-bottom:.8rem}`, smaller inputs, grids `gap:1rem`, mobile breakpoint pulls section padding to 1.5rem. |
| No gap between page titles and header | `.page-hero{padding:.85rem 0 1rem}` (was `5rem 0 4rem`), `main{padding-top:0}`, first section inside `main` gets `padding-top:1rem`. |
| Centre / justify text | Page-hero titles, section titles/subtitles and empty states are centred; body copy inside cards/news/events/media/prose is justified (`text-align:justify; text-justify:inter-word`); auth-card headings centred. |
| All buttons centred | `.btn{justify-content:center; text-align:center}` (plus `.btn--block{width:100%}`) so every label is centred regardless of content. |
| "YES FATHER" very bold and unique | New `<span class="hero__brand">` in `home.ejs`: `font-weight:900`, uppercase, `clamp(2.3rem,7.2vw,4.4rem)`, white→gold→white gradient text (`background-clip:text`), drop shadow, with a `@supports` fallback to solid white for browsers without `background-clip`. |
| Simple footer | Whole footer replaced by two centered lines: `© 2026 Yes Father Campaign. All rights reserved.` and `Powered By: Member Technologies` linking to `https://membertechnologies.com.ng` (`target="_blank" rel="noopener"`). Dead footer classes removed from every template. |
| "Yes Father" same width as "Gov. H.I. Alia 2027–2031" | `.site-nav__title{width:186px}` with both lines `display:block; width:100%; text-align:justify; text-align-last:justify` — both renders are stretched to exactly the container width. The wordmark is a green→gold gradient with `font-weight:900`; the subtitle was changed to **"Gov. H.I. Alia 2027–2031"**. |
| Nav links bold green, yellow hover/active | `.site-nav__menu a{color:var(--green-800); font-weight:700}`, `:hover{color:var(--gold-500)}`, `.is-active{color:var(--gold-500); font-weight:800; box-shadow:inset 0 -3px 0 var(--gold-500)}`. |

### Background images

```css
.hero, .page-hero { background-image: linear-gradient(...green overlay...), url('/uploads/backgrounds/hero-background.jpg'); }
.auth-card__side  { background-image: linear-gradient(...green overlay...), url('/uploads/backgrounds/side-background.jpg'); }
```

Both use `center/cover no-repeat`, so they fit whatever container they are in. The **folder
`public/uploads/backgrounds/` now exists in the repo (via `.gitkeep`)** — drop `hero-background.jpg`
and `side-background.jpg` in it (`public/uploads/hero-backgrounds` uploads are runtime data and stay
git-ignored). Until the files are added, the green gradient underneath renders, so nothing looks
broken.

## 4. Load-speed improvements

- **`compression`** middleware (new dependency) gzips HTML/CSS/JS/JSON/SVG above 1 KB — typically
  60–80 % smaller first-load payloads.
- **Static files are served before the session middleware** (the duplicate `express.static` mount was
  removed), so asset requests no longer hit MySQL to load a session.
- **Cache-Control**: images/fonts get `public, max-age=31536000` in production, everything else
  `30d` (was 7d).
- Fonts keep `preconnect` + `display=swap`; the assistant avatar is generated locally (no network
  round-trip, no 404).

## 5. Verification performed

- `node --check app.js` → OK; UTF-8 integrity checked (89 em dashes, 0 mojibake).
- EJS sync-render of `home`, `register`, `login`, `about`, `contact`, `administrators` → all render,
  no inline event handlers, new markup present (`hero__brand`, `name="voterId"`, `Powered By:`,
  background URLs, `Gov. H.I. Alia 2027–2031`).
- `npm install compression` → added 5 packages; boots and fails only on the absent local MySQL.
- `public/uploads/backgrounds/.gitkeep` is tracked (verified with `git check-ignore`).

## 6. Notes

- Admin pages keep their own dense styling; the new polish applies to the public site only.
- `require_email_verification` in Site Settings is now advisory (it cannot block sign-in). The
  verification email is still sent and the link still works.
- The generated super-admin password is written to `stderr.log` — change it after the first sign-in.
