# Yes, Father — Governor Hyacinth Alia 2027–2031

Campaign website and content-management platform for the **Yes, Father** re-election campaign.
It is a single Express application (`app.js`) with server-rendered EJS views and a MySQL database accessed through Sequelize.

## Features

- **Public site** — home, about, manifesto, scorecard, media centre, news, contact, live streaming.
- **User accounts** — registration, email verification, sign-in, password reset.
- **Admin console** (`/admin`) — dashboard, users, administrators, roles & permissions, news, events,
  media library, manifesto, scorecard, live streams, contact messages, email settings, AI configuration,
  social/site/security settings, activity logs, reports and profile.
- **Election management** — per-election settings (contested parties, registered voters), agent uploads with an
  auto-selected place, verification/publishing, cross-level discrepancy comparison, situation room and the public
  Live/Past results tabs.
- **"Yes Fada" AI assistant** — Google Gemini (primary) with Groq fallback and optional live web search.
- **Live streaming** — YouTube embeds via `youtubeVideoId`; the legacy MediaMTX columns
  (`streamKey`, `playbackUrl`, `recordingUrl`) are kept for backward compatibility.
- **Hardening** — Helmet CSP, CSRF protection, rate limiting, Cloudflare Turnstile, bcrypt hashing,
  hashed IPs in logs, cryptographically random tokens.

## Requirements

- Node.js >= 20
- MySQL 8+ (or MariaDB 10.6+)

## Setup

```bash
npm install
copy .env.example .env      # Windows  (macOS/Linux: cp .env.example .env)
npm start                   # http://localhost:3000
```

Create an **empty** database and database user first, then set the values in `.env`
(`SESSION_SECRET` is mandatory and must be at least 32 characters).

On first boot the app creates every table (`sequelize.sync({ alter: false })`), applies additive
`runSafeMigrations()` column migrations, and seeds permissions, roles, the super administrator,
default site settings, AI configuration, email templates and media categories.

Admin sign-in: `/admin/login`, using `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` from `.env`.
Change that password immediately after the first sign-in.

## Scripts

| Command | Description |
| --- | --- |
| `npm start` | Start the server (`node app.js`) |
| `npm run dev` | Same as `npm start` (restart manually after edits) |

## Logging, health check & diagnostics

- Every error, warning and lifecycle event is appended to **`stderr.log`** in the project root
  (ISO-timestamped, auto-rotated to `stderr.log.1` at 5 MB, git-ignored). This works even when the
  app is started by a hosting panel, PM2, systemd or cron with no visible console.
- **`GET /healthz`** returns JSON — HTTP `200` when MySQL is reachable, `503` when it is not.
- The `[STARTUP]` log line records the Node version, PID, `HOST`/`PORT`, `APP_URL` and the database
  target (never passwords), plus the resolved bind address once the server is listening.
- `HOST` (default `0.0.0.0`) controls the bind address; `PORT` defaults to `3000`;
  `STDERR_LOG_MAX_MB` (default `5`) controls log rotation.
- Uncaught exceptions, unhandled rejections, `EADDRINUSE`/`EACCES` listen failures and every
  unhandled request error (with method, URL, IP and stack) are logged.

## Project structure

```text
app.js          Entire backend: models, safe migrations, seeders, middleware and all routes
views/          EJS templates — admin/, public/, partials/, errors/
public/         Static assets; public/uploads/* is git-ignored (folders are recreated on boot)
.env.example    Documented environment template (secrets are placeholders)
stderr.log      Runtime error log, created on first boot (git-ignored)
RESULT-*.md     Per-task solution write-ups
```

## Deployment (cPanel / LiteSpeed / Passenger)

Shared hosting does **not** execute `app.js` when you upload it — the folder is served as static
files (you will see "Index of /") until the app is registered. In cPanel → **Setup Node.js App**:

- Node.js version ≥ 20, application mode **Production**
- **Application root:** a folder *outside* `public_html` (e.g. `yes-father`)
- **Application URL:** your domain (e.g. `wmca.online`)
- **Application startup file:** `app.js`
- Then **Run NPM Install** → **Restart**

`PORT` is supplied by Passenger as a unix socket path; the app accepts both socket paths and
numeric ports, and binds `0.0.0.0` for plain Node / PM2 / nginx. Do **not** hard-code `PORT` for
Passenger. After deploying, `https://<domain>/healthz` must return `{"database":"connected"}`.

`.htaccess` in the project root disables directory listings and blocks direct download of source,
config, docs and logs when the folder is web-reachable.

### Updating the deployment (`git pull` / cPanel "Update from Remote")

```bash
cd ~/yes-father          # the application root
git pull origin main     # or cPanel → Git™ Version Control → Manage → Update from Remote
npm install              # only when package.json changed
# then Restart the app in cPanel → Setup Node.js App
```

`package-lock.json` is intentionally **git-ignored**: the hosting account regenerates it for its own
platform/npm version, and a tracked copy makes pulls fail with *"The following untracked working tree
files would be overwritten by merge"*.

If a pull ever stops with that message, Git found a server-side file that the incoming commit also
contains. Remove **only the files it lists**, then pull again:

```bash
git status --short            # shows what is in the way
mv <listed-file> <listed-file>.bak
git pull origin main
```

On cPanel without a terminal: **File Manager → application root → rename/delete the listed file →
Git Version Control → Update from Remote.**

### "Your local changes … would be overwritten by merge" (cPanel stops updating)

```
error: Your local changes to the following files would be overwritten by merge:
        app.js
Please commit your changes or stash them before you merge.
Aborting
```

Git is protecting a file that was **edited inside the deployment** (directly on the server, by an older
aborted update, or by an editor opened over FTP). The repository is fine — the server's copy simply differs
from the commit being pulled, so `Update from Remote` refuses to overwrite it.

#### Permanent fix — do this once, then the error cannot recur

```bash
cd ~/yes-father                       # the path shown in cPanel → Git™ Version Control → Manage
bash scripts/safe-pull.sh --configure # merge.autoStash → cPanel's own pull stops aborting
bash scripts/install-autopull.sh      # cron every 10 min: repair + pull + verify + restart
```

What each layer guarantees:

| Layer | Effect |
|---|---|
| `--configure` | sets `merge.autoStash` / `rebase.autoStash` **on the repository**, so the *cPanel button itself* stashes the local edit instead of ending with “Aborting” |
| cron job (`install-autopull.sh`) | every 10 minutes: backs up conflicting files (`*.server.bak`), restores them from the branch, pulls fast-forward, verifies `HEAD == origin/main`, **repairs conflict markers an auto-stash may have left**, installs dependencies when `package.json` changed and touches `tmp/restart.txt` so Passenger/LiteSpeed reloads the app |
| `.gitattributes` + `core.autocrlf=false` | removes the whole “CRLF checkout looks like local edits” class of this error |

Log: `~/safe-pull.log`. Undo with `bash scripts/install-autopull.sh --remove`.

**Check before pulling** (read-only, exit code 0 = safe / 1 = blocked):

```bash
bash scripts/safe-pull.sh --check
```

**One-shot repair + deploy** (same code path the cron job uses):

```bash
bash scripts/safe-pull.sh            # backup → reset → pull → verify → restart
bash scripts/safe-pull.sh --repair   # only repair a half-finished pull (conflict markers)
```

> An auto-stash that conflicts can leave `<<<<<<<` markers inside a file. `--repair` (or the next cron run)
> restores that file from `origin/main` and keeps the server copy as `<file>.server.bak` — markers should
> never be left in a view.


**Step 0 — see what the server actually changed (10 seconds, worth it):**

```bash
cd ~/yes-father            # the path shown in cPanel → Git™ Version Control → Manage
git status --short
git diff -- app.js | head -80
```

If that diff contains a real hotfix, keep it (the steps below save it as `app.js.server.bak`); move it into
`.env` or into the repository instead of leaving it as a server edit.

**Option A — the tested helper (recommended).** It handles both this error and the “untracked working tree
files would be overwritten” variant:

```bash
cd ~/yes-father
bash scripts/safe-pull.sh
```

It fetches, prints the incoming commits, copies every conflicting local file to `<file>.server.bak`, removes
it so the merge can write, pulls fast-forward (merging only if the branch diverged), then verifies
`HEAD == origin/main` and reminds you to run `npm install` when `package.json` changed. `*.server.bak` is
git-ignored, so the next update is not blocked by the backups.

*Verified on a throwaway repository that reproduces this exact failure:* plain `git pull` aborts with the
message above; the script exits `0`, lands on the new commit, keeps `app.js.server.bak` with the server's
version and reports `HEAD == origin/main`.

**Option B — one file, manual (what the error asks for):**

```bash
cd ~/yes-father
cp -f app.js app.js.server.bak      # keep the server's version
git checkout -- app.js              # or: rm -f app.js
git pull --ff-only origin main
```

**Option C — cPanel without a terminal:** File Manager → application root → rename the offending file to
`app.js.server.bak` → **Git™ Version Control → Manage → Update from Remote**. (Renaming removes the file from
Git's view, which is all Git needs.)

**Option D — throw every server edit away** (only when you are certain nothing local matters):

```bash
cd ~/yes-father
git fetch origin main
git reset --hard origin/main
git clean -fd -e node_modules -e .env -e stderr.log -e public/uploads -e '*.server.bak'
```

**After any of the above:**

```bash
npm install --omit=dev     # only when package.json / package-lock.json changed
# cPanel → Setup Node.js App → Restart
curl -s https://yes-father.com/healthz | grep -o '"revision":"[^"]*"'   # → 2026-12-06-r15
```

Then inspect any `*.server.bak` files (`git diff --no-index app.js app.js.server.bak`), fold anything worth
keeping into `.env` or the repo, and delete them.

> **Why it happens / how to avoid it:** never edit tracked files directly on the host. Site content belongs in
> the database (Website Config, news, manifesto…), secrets in `.env`, everything else in the repository.
> `.gitattributes` forces LF line endings, so a Windows checkout can no longer create phantom “local changes”
> on the Linux host, and `*.server.bak` is ignored so backups never block a later update.


### Admin sign-in troubleshooting

Every failed administrator sign-in is now explained in `stderr.log`
(`no administrator with that email address`, `account disabled`,
`password does not match the stored hash`) with any typos masked (`su****@domain.tld`).

**Recover the password without a terminal:**

1. Put the credentials you want in `.env`:
   ```dotenv
   SUPER_ADMIN_EMAIL=you@example.com
   SUPER_ADMIN_PASSWORD=YourNewPassword123
   SUPER_ADMIN_RESET_PASSWORD=true
   ```
2. Restart the app — the existing super admin's password is reset from `.env`
   (`[SEED] SUPER_ADMIN_RESET_PASSWORD=true — password for … was reset from .env.`).
3. Sign in at `/admin/login`, then **remove `SUPER_ADMIN_RESET_PASSWORD`** (or set it to `false`) and
   restart, so a password you later change in the UI is never overwritten again.

**With a terminal (cPanel → Terminal):**

```bash
node scripts/set-admin-password.js --list                       # which accounts exist?
node scripts/set-admin-password.js you@example.com 'NewPass123' # reset (or --create)
```

## Database schema & seeding

Every boot runs a non-destructive bootstrap, so the app self-heals after a row is deleted or the
tables are dropped:

1. **Table check** — every model table is compared against the live schema (`SHOW TABLES`).
   Missing tables are created (Sequelize emits `CREATE TABLE IF NOT EXISTS` with the model's
   columns, indexes and foreign keys), and the app logs exactly which ones it created.
2. **Column check** — `runSafeMigrations()` adds any missing columns to existing tables
   (additive only: nothing is ever dropped, renamed or truncated).
3. **Seed check** — permissions, roles, site settings, email templates, media categories, the AI
   configuration and the super admin are created with `findOrCreate`, so any row deleted by hand
   **comes back on the next restart**.

The leadership directory (`leadership_officials`) and its five `leadership.*` permissions follow the same
rules: the table is created on boot and missing permissions are re-created, while the officials themselves are
never seeded — the administration adds them under **Admin → Leadership**.

If no administrator exists and `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` are not configured, a
super admin is generated and the credentials are printed once to `stderr.log` — a wiped database can
never leave you locked out. Change that password after signing in.

## Registration & email

- **Names are collected as First name / Middle name (optional) / Surname** and stored as one display name
  (`users.full_name` = `First Middle Surname`), which every greeting, e-mail and admin list reads. Each input
  has the proper `autocomplete` hint (`given-name`, `additional-name`, `family-name`). A legacy `fullName`
  field is still accepted by the route, so old cached forms keep working.
- **Gender offers only Male and Female** on `/register` (plus a “Select gender” placeholder); the route stores
  `male`/`female` or `NULL`. The account page shows the same two options and keeps a legacy
  “Other / Prefer not to say” option only for supporters who already stored it.
- Sign-up creates an **already-active** account (`isEmailVerified = true`) — email verification is
  informational and never blocks sign-in. A confirmation email is still sent.
- The form also collects an optional **Voter's Identification Number (VIN)**, stored encrypted at
  rest alongside the optional NIN. Neither is ever displayed publicly.

## Supporter profile photo

- On `/account` (and the admin profile) the **avatar is clickable**: it labels a hidden
  `input[type=file][name=avatar]`, so tapping the photo opens the picker and the chosen image is uploaded
  immediately (`POST /account/avatar`, guarded by `avatarUpload`).
- **Every profile picture is compressed before it is saved.** `avatarUpload` is a dedicated multer instance
  with `memoryStorage()`, so the raw upload never touches the disk; `saveCompressedAvatar()` then runs sharp:
  auto-rotate by EXIF → centre-crop with `sharp.strategy.attention` (keeps the face in frame) →
  `AVATAR_MAX_DIMENSION`² WebP at `AVATAR_WEBP_QUALITY` → write **only** that file to
  `public/uploads/avatars/avatar-<timestamp>-<id>.webp`. Metadata (GPS, camera) is dropped by the re-encode.
  A 1600×1200 camera JPEG becomes a 512×512 WebP of a few dozen KB and the boot/route log records it:
  `[UPLOAD] Profile picture compressed: 186 KB → 9.7 KB (−95%), 512×512 WebP q82.`
- Tunable in `.env` (all optional): `AVATAR_MAX_DIMENSION` (128–1024, default **512**),
  `AVATAR_WEBP_QUALITY` (40–95, default **82**) and `AVATAR_MAX_UPLOAD_MB` (1–50, default **10** — anything
  larger is rejected before compression, which also bounds memory use).
- `users.avatar_path` is added on boot by `runSafeMigrations()`, and administrator avatars go through the same
  compressor. **Remove photo** clears the column and deletes the stored file (with a short retry, because
  Windows can hold a handle right after sharp reads it).
- If sharp cannot decode an upload the supporter sees “That picture could not be processed…” and the previous
  avatar is left untouched — nothing broken is ever stored. Oversized uploads are caught by the parser wrapper
  and flash “That picture is too large — please choose an image under 10 MB.” instead of a 500 error page.

## Deletion confirmations

Every destructive action asks first — each delete form carries
`onsubmit="return confirm('…')"`, and `views/partials/admin-footer.ejs` adds a **safety net** that binds a
confirmation dialog to any `form[action$="/delete"]` that does not already have one, so a future delete button
can never fire silently. The test suite scans `views/admin/*.ejs` and fails if a delete form has no prompt.

## Design & assets

- `public/uploads/backgrounds/side-background.jpg` — background of the auth card's side panel
  (login / register).
- `public/uploads/backgrounds/hero-background.jpg` — optional background of the **home** hero only.
  Page heroes (About, Manifesto, Contact, Media, Scorecard, Live, Account) are now painted in CSS with
  the four flag colours, so they need no image at all.
- Upload the JPGs there (the folder exists in the repo via `.gitkeep`); until they are present the styled
  gradient underneath is used, so nothing breaks.
- Layout, typography and colour polish live in one stylesheet at the end of
  `views/partials/public-footer.ejs`, which is loaded last on every public page and therefore wins
  the cascade over page-specific rules.
- **Header call to action.** There is no separate *Sign In* button any more: a single
  **Join the Movement** button (`<details class="nav-join" id="navJoin">`) drops down **Sign in** and
  **Register**, closing on outside click, `Escape`, after choosing an option, and — like the mobile menu —
  never staying open when the viewport returns to the desktop layout. Below 960 px the panel becomes a static
  block inside the mobile menu so both options stay full-width and tappable.
- **Leadership** sits between *Live* and *Contact* in the primary navigation (and in the mobile menu).

## Performance

- `compression` gzips/deflates every text response (HTML, CSS, JS, JSON, SVG) above 1 KB.
- Static assets are mounted **before** the session middleware, so images and CSS never touch the
  session store; images/fonts get `Cache-Control: public, max-age=31536000` in production.
- Remote fonts are preconnected and use `display=swap`; the assistant avatar is generated locally
  instead of being fetched.

## Editable site settings (Website Configuration)

These keys are edited in **Admin → Website Config** and are now rendered by the public site:

| Setting | Where it appears |
|---|---|
| `site_title` | `<title>` fallback on public pages |
| `site_tagline` | home hero headline **and** the `<meta name="description">` |
| `contact_email` / `contact_phone` / `campaign_office_address` | contact page → “Ways to reach us” |
| `facebook_url` … `whatsapp_url` | contact page → “Follow the campaign” |

`DEFAULT_SITE_SETTINGS` in `app.js` is the single source of truth (used by the seeder, as the
fallback when a row is missing, and exposed to every template as `site`). Values are cached in memory
for 30 seconds and the cache is **invalidated the moment an admin saves**, so edits are visible
immediately. Saving with `findOrCreate` also re-creates any key that was deleted from the table.

## Media attachments (news, manifesto, scorecard, events)

- **Create forms** gain a *Feature image* / *Cover image* file input (JPG, PNG or WebP).
- **Existing items** get an inline *Image* / *Cover* uploader in the admin list; the manifesto edit
  form also has a *Remove current image* checkbox.
- Files land in **`public/uploads/content/`** (git-ignored), images only, size-limited by
  `UPLOAD_MAX_SIZE_MB` (**100 MB by default**), and the previous file is deleted when it is replaced.
- Every multipart form shows a **real upload progress bar**: the admin footer sends the form with
  `XMLHttpRequest`, fills the bar from `xhr.upload` progress (`0→100 %`), switches to
  *Upload complete ✓* when the body has been sent, then opens the returned page. Files larger than the
  limit are rejected in the browser with the file name, its size and the limit.
- The limit is declared once in `app.js` (`UPLOAD_MAX_SIZE_MB`, default **100**) and mirrored to the
  browser through `<meta name="upload-max-bytes">`, so the client-side check can never drift from multer.
  > Cloudflare's **free** plan caps request bodies at 100 MB, so with the default limit a very large video
  > can be refused by the edge with a 413 before Node sees it. Raise `UPLOAD_MAX_SIZE_MB` only if your
  > proxy/plan allows it, or keep videos under ~95 MB.
- Public rendering: home news cards, home event cards, manifesto sector headers, and a cover strip of
  scorecard editions above the interactive book.
- Multipart uploads validate CSRF after the file is parsed (`csrfAfterUpload`) and the endpoints are
  registered in `MULTIPART_UPLOAD_ROUTES`, so the earlier “403 invalid csrf token” class of bug cannot
  return.

## Election management, roles and users (r26)

**Election Settings** (`/admin/election/settings`, permission `election.settings`)

- Every election of the day is its own row (`elections` table): name, date, description, sort order, active flag
  and its **own list of contested parties** (JSON on the row, editable from the checkboxes). Several elections can
  be active at the same time; inactive ones disappear from the public results page.
- **Registered voters per polling unit** are edited in bulk below the list: pick a ward in the cascade, type the
  number for each polling unit and save (`POST /admin/election/settings/voters`). The same number is also editable
  on the polling-unit row in Constituency Settings and is prefilled for the agent's ballot accounting.
- Results are now unique per **(election, polling unit)** — `ensureElectionResultIndexes()` drops the legacy
  single-column unique index at boot and creates `election_results(election_id, polling_unit_id)`. Rows uploaded
  before elections existed are attached to the seeded **General Election**.

**Agents upload per election** (`/admin/election/upload`)

- Pick the election in the first field; the page reloads with exactly that election's parties, so the agent only
  types the figures on the real ballot.
- An agent **never chooses their place**: when they cover one polling unit it is preselected, otherwise the
  polling-unit list is limited to the units under their assigned ward/LGA (`pollingUnitsWithin()`), and the
  server still re-checks the jurisdiction on POST.
- Every upload also writes an immutable row to `election_result_submissions` (level = the agent's assignment
  level).

**Results comparison** (`/admin/election/results/compare`, permission `election.verify`)

- Groups the submissions of one election by polling unit, keeps the latest submission of each level/agent and
  diffs the ballot accounting and every party's votes. Units reported differently by two sources are flagged with
  the spread per figure.

**Roles, users and admin access**

- **Add Role** (`POST /admin/roles`, permission `roles.create`): name → slug, description and optional starting
  permissions; custom roles can be renamed (`POST /admin/roles/:id`) and deleted (`roles.delete`) once no
  administrator holds them. System roles stay read-only.
- **Users tab** now has Edit and Delete for every supporter. The edit modal (one shared dialog) changes the
  profile and assigns **admin dashboard roles**. Granting any role creates/updates a linked `administrators` row
  with the same email and password hash, so the supporter signs in at `/admin` with their existing password.
  Removing every role clears the links and deactivates that administrator.
- Choosing **Electoral Agent** requires an area: the modal shows the full State → Zone → Federal → LGA → State
  Constituency → Ward → Polling Unit cascade, and the deepest value picked becomes the `constituency_agents`
  assignment. Saving without an area is refused.
- The sidebar is **permission-driven** (`res.locals.adminModuleAccess`): each link is shown only when the
  administrator holds `<module>.view`, so a user sees exactly the features their role(s) permit.

**Public results**

- The Live/Past results page resolves one election (explicit `?election=`, else the single active one) and shows
  its name; an election selector appears when more than one is active.
- All filters (cascade + search) sit behind a single **Filters** button that opens a modal on the public results page,
  at every screen width (`.filter-shell--always`); the admin settings and comparison screens keep the cascade inline.

## Media Centre tabs: news + media in one place (r28)

`/media` is now a three-view page:

- **Everything** (the landing view, no `?tab=`) — a curated combination: the lead published story with its image,
  two smaller story cards beside it, then two columns ("Latest news" and "From the media centre").
- **`?tab=news`** — published news only (`news_posts.is_published = 1`), newest first, with a full-width lead card
  and a responsive grid; every card links to the new public article page.
- **`?tab=media`** — the media-library files only (unchanged grid, filters, pagination).

The card markup lives in `views/partials/media-card.ejs` and `views/partials/news-card.ejs` so all three views stay
consistent, and pagination keeps the active tab, search and filters.

**Public news articles** — `GET /news/:slug` renders `views/public/news-article.ejs` (title, date, cover image,
sanitised body, related stories) with `NewsArticle` JSON-LD; unpublished or unknown slugs fall through to the normal
404. Home-page news cards and the sitemap (`/sitemap.xml`, priority 0.6) now point at those URLs.

## Political parties register (r28)

- New `political_parties` table (name, abbreviation, colour, sort order, active) seeded once from the built-in list
  and cached for a minute (`loadPoliticalParties`). **Admin → Election → Political Parties** lists it with inline
  edit/delete and an "Add a political party" form (`election.parties` permission).
- **Election Settings** now picks contested parties **from a dropdown of that register** and shows them as removable
  chips (`data-party-picker`), with a `<noscript>` multi-select fallback. Elections store only the party codes, so
  renaming a party or changing its colour instantly updates the upload form, the results tables and every public page
  (`electionParties()` resolves codes through the register).
- A party that contests an election cannot be deleted (the flash names the elections); renaming its abbreviation
  rewrites the stored codes of every election that used it.

## Situation Room, sub-tabs and mobile filters (r28)

- The Election group in the sidebar now starts with **Situation Room**, which nests two sub-tabs —
  **Election Dashboard** (`/admin/election`) and **Incident Reports** (`/admin/election/incidents`, renamed from
  "Situation room"). The same pair appears as an in-page tab bar (`views/partials/election-subtabs.ejs`) on both
  pages; the sidebar marks exactly one current item (`aria-current="page"` on the group, or on the deepest sub-tab
  for `/incidents/new`).
- **Filters are modal on phones.** `election-filters.ejs` gained `filterCollapsible` (mobile-only; the public
  results page still passes `filterAlways` to keep the modal at every width). Results & Publishing, Compare
  Submissions, Election Settings, Incident Reports (status/severity + cascade in one sheet) and the Agents &
  Assignments form all collapse behind a single **Filters** / **Assign an agent** button at ≤760 px and stay inline
  on desktop.
- The Constituency Settings level pills (`cs-levels`) become a **dropdown** at ≤760 px
  (`data-cs-level-select`), so the levels never overflow a phone screen.

## The assistant cites at most two links (r28)

Replies used to end with a wall of links. Two changes fix that:

- The system and grounded prompts now carry an explicit **link budget**: at most **two** links in a whole answer,
  only when a link genuinely helps, never one per point, never a repeated URL, never a closing list of links.
- `AI_MAX_LINKS_PER_REPLY` (default **2**, 0–6) is enforced server-side. `limitReplyLinks()` trims a finished reply
  and `createLinkBudgeter()` does the same for the streamed answer — it releases whole sentences so a URL is never
  cut in half, keeps the words of an over-budget markdown link, drops the address, and tidies dangling "at …"
  phrasing. Measured with `scripts/probe-ai-links.js`:

```
LINKS 2 [ 'http://localhost:3000/manifesto', 'http://localhost:3000/scorecard' ]
```

## Admin layout, collapsible asides and mobile ordering

**Administration aside** (`views/partials/admin-sidebar.ejs` + `admin-header.ejs`)

- **One active link per page.** Highlighting is resolved from the **current path** (an exact match wins, then
  the deepest matching sub-path) rather than from the permission module, so sidebar groups whose links share
  one module — every Election tab is module `election` — light up only the tab you are actually on. The active
  link also carries `aria-current="page"`.
- Dark panel (`#04231a → #062b1d`) pinned to the **left on every screen size**, mobile included.
- **Collapsible:** the topbar button (and `Esc` on phones) toggles the icon rail; the choice is remembered
  in `localStorage` (`yf.sidebar.collapsed`). On phones the 58 px rail is the default so the content stays
  usable.
- Expanded on a phone it takes **at most 70 % of the viewport** (`min(70vw, 260px)`) — it never fills the
  screen width. Desktop keeps the 260 px column / 74 px rail.
- The old off-canvas drawer with its overlay was removed: the aside is always on screen, just narrower.

**About page aside** (`.about-toc`, `views/public/about.ejs`)

- Dark panel at the left of a two-column grid; the biography (`.about-content`) is **always to the right
  of it** — the columns are `minmax(0,40%) minmax(0,1fr)` on phones and `minmax(0,260px) minmax(0,1fr)`
  above 900 px, so the aside is 40 % of the screen on mobile and never stacks above the text.
- **Collapsed = sticky pill under the header.** `is-collapsed` turns the panel into a self-width pill
  (`width:fit-content`) that sits at the **top-left of the about-content area** and is **`position:sticky;
  top:92px`** (76 px below 900 px), so it follows the reader down the biography but never rides up over the
  site header and is always visible. To make that possible the collapsed layout becomes `display:block`
  (the sticky containing block is the whole biography). The biography spans the full width
  (`.about-layout.is-toc-collapsed`) and `▾` rotates to `▴` to reopen.
- **Justified copy.** `.about-block__body p` is `text-align:justify` with `text-align-last:left`, so every
  biography paragraph reads as an even block (headings, lists and tables keep their own alignment).
- **Closes on an outside click** (or `Esc`, or after following a section link), and the state is remembered
  in `localStorage` (`yf.aboutToc.collapsed`); phones start collapsed.
- Both grid tracks are `minmax(0, …)`, children are `min-width:0; max-width:100%` and long words wrap
  (`overflow-wrap:anywhere`), so the About layout can never grow wider than the `.container` shared by the
  header and footer — no sideways scrolling on phones. Tables scroll inside their own box below 640 px.

**Public navigation and header wordmark** (`views/partials/public-nav.ejs`)

- Below 960 px the menu is a dropdown **half the screen wide** (`width:50%; max-width:50%`) anchored under
  the hamburger, with round left corners — it no longer covers the full width.
- It closes on **any click outside** the panel (plus `Esc`, tabbing focus away, following a link, or
  resizing back to the desktop layout).
- The wordmark's second line (`Gov. H.I. Alia 2027–2031`) is **bold and red (`--red-500`)** and is forced to
  **exactly the same width** as `Yes, Father`: the two lines share an `inline-grid` column and `fitBrand()`
  measures both without tracking, then letter-spaces whichever line is narrower. Re-run on
  `fonts.ready`, `load` and `resize`, so the widths stay equal after webfonts swap in.

**Contact page:** below 900 px the layout becomes one column with the **form first**
(`.contact-form-wrap{order:-1}`), followed by the contact details.

## Theme, hero artwork and brand assets

**Palette:** green (`--green-*`), **red `#ba0606`** (replaces the old gold/yellow everywhere), **blue
`#03a9fc`** for balance, and white. The CSS tokens are `--red-500` / `--red-400` / `--red-100` and
`--blue-500` / `--blue-400` / `--blue-100`; the legacy `--gold-*` names now resolve to the red values so
older rules keep working.

**Backgrounds** (upload these JPGs to `public/uploads/backgrounds/`):

| File | Used by |
|---|---|
| `desktop-hero-background.jpg` | the home `.hero` above 820 px (only while `.hero` has no flag background) |
| `mobile-hero-background.jpg` | the home `.hero` below 820 px |
| `side-background.jpg` | `.auth-card__side` (login / register) |

Each layer is a `linear-gradient(...translucent green/blue/red...)` over the photo, so the artwork shows
through while all text stays readable.

**Page heroes** no longer use a photo: `.page-hero` is painted with the same flag artwork as the home
hero — `#218A0A` base, halftone dots, and two curved ribbons (`::before` / `::after`) carrying
green → red → white → blue. Every colour stop is duplicated (e.g. `22% 44%`) so the four colours meet on a
**hard edge** and never diffuse into each other. The copy sits in a blurred translucent panel
(`.page-hero > .container`) with a red left border, so white text stays readable over the white band.

**Favicon & header brand:** `public/favicon.png` (192×192) is the favicon *and* the header/sidebar/
auth-card logo. `favicon.svg` remains as an alternate icon.

> Favicon hardening: the PNG is declared as `icon`, `shortcut icon` and `apple-touch-icon` in every
> `<head>`, a `/favicon.ico` route serves the same PNG (browsers request it directly, which used to
> 404), and the file is regenerated from the SVG at boot if it is ever missing.

**Hero portrait:** upload it in **Admin → Website Config → Hero portrait** (stored under
`public/uploads/content/`, setting key `hero_portrait`). It is shown on the home hero immediately;
without it the “portrait pending” artwork is used.

### Hero slideshow (ported from the campaign banner design)

The home hero is a **rally-banner composition built in CSS**: sweeping green → red → blue ribbons,
halftone dots, light beams and a crowd-silhouette band, with the copy inside a blurred translucent card
so it stays readable. Page heroes and the auth-card side reuse the same artwork.

**Admin → Website Config → Hero slideshow** manages the portrait stage:

| Feature | Detail |
|---|---|
| Media | images (JPG/PNG/WebP) **or** short videos (MP4/WebM) |
| Caption + description | both editable per slide and shown in a caption bar on the slide |
| Autoplay | rotates every **3 s** when there is more than one slide; dots to jump; pauses on hover/focus |
| Video | `muted` + `loop` + `playsinline` + autoplay (browser-safe: no sound) |
| Ordering / visibility | `sortOrder` + *Active* checkbox per slide |
| Fallback | no slides → the single *Hero portrait* setting → branded “YF” placeholder |

Mobile is laid out separately: the hero fills `100svh − navbar`, every block is size-clamped and the
media stage is capped (`29svh`, `23svh` on short screens), so nothing in the hero is truncated.

**Refinements:** all hero copy is **centred** (including the slide caption), the artwork uses the
**four exact flag colours** — `#218A0A`, `#FFFFFF`, `#2F94F7`, `#ED1111` — as **solid bands with no
blending**, each with a fair share of the ribbon (top 22/22/14/42 %, bottom 30/18/26/26 %), and the
single *Hero portrait* was retired: the hero is driven only by the slideshow (no slides → branded
placeholder). `cta-card__actions` are centred too.

**Compact layout:** header → hero/page-hero now has no gap, hero content elements have no vertical
spacing, the hero buttons and meta items are forced onto a single line at every width, the auth card
side is centred and condensed, and the global section/card/form rhythm was tightened.

## AI assistant troubleshooting

### Speed: the answer starts in about a second (r27)

The assistant used to block until a whole answer was generated, after doing a campaign lookup *and* an optional
web search, while walking up to six model names in sequence — exactly the combination that made it feel slow.
It now streams and is bounded end to end:

1. **The answer streams over SSE.** `POST /api/ai/chat` answers `text/event-stream` when the browser asks for
   it (`Accept: text/event-stream`): `data: {"delta":"…"}` frames arrive as the model writes, `data:
   {"done":true,…}` closes the turn and `data: [DONE]` terminates the stream. The widget
   (`views/partials/chat-interface.ejs`) paints the bubble on the first delta with a blinking caret, and falls
   back to the JSON reply if the server (or a proxy) does not stream. The JSON path is still supported for any
   other client.
2. **Gemini and Groq are raced in parallel.** `generateAssistantReply()` starts the first model of each
   provider at the same time and keeps whichever produces the first token (`abortOtherLanes()` drops the other),
   so an overloaded provider (Gemini answers `503 high demand` for the big `flash` models regularly) can never
   delay the reply. The remaining models of each provider are only walked if nothing streamed at all.
3. **Models the key actually lists come first.** Both providers are discovered and ranked at boot
   (`listGeminiModels` / `listGroqModels`, cached 10 minutes). A configured name the account cannot use — e.g.
   the fictional `gemini-4-hydrogen`, or the Llama models an account no longer has — is skipped instead of
   costing a round-trip on every message, and small/“lite” models are preferred because their first token
   arrives much sooner (`aiCandidatesFor`). Names that answer 404 are remembered for 30 minutes, names that
   never produce a token are deprioritised for 5 minutes (`aiNoteModelFailure`).
4. **Every stage has a deadline.** `AI_REPLY_BUDGET_MS` (default **9000 ms**) caps the whole reply; the
   campaign lookup gets `AI_CONTEXT_BUDGET_MS` (2.5 s, and no longer runs before the site map — they overlap),
   the search gets `AI_SEARCH_TIMEOUT_MS` (3 s, and runs *in parallel* with the campaign lookup when the
   question clearly asks about the outside world), and each model attempt gets `AI_MODEL_TIMEOUT_MS` (7 s) with
   a short leash until its first token (`firstTokenTimeoutMs`) so a silent model is dropped quickly without
   cutting off a model that is answering.
5. Nothing waits on the database after the answer: the conversation row is written in the background
   (`recordAiConversation`) and the config row is cached for 10 seconds (`getAiConfigCached`).

Measured with `scripts/probe-ai-latency.js` on this machine (healthy connection, production keys):

```
POST /api/ai/chat  (stream)  headers 147 ms · first token 1118 ms · total 1261 ms
POST /api/ai/chat  (json)    total 1011 ms
```

The same probe is the quickest way to re-check a deployment:

```bash
node scripts/probe-ai-latency.js http://localhost:3000/api/ai/chat "Who is Governor Hyacinth Alia?"
node scripts/probe-ai-latency.js http://localhost:3000/api/ai/chat "How can I contact the campaign?" --json
```

Optional overrides in `.env`: `AI_REPLY_BUDGET_MS`, `AI_MODEL_TIMEOUT_MS`, `AI_CONTEXT_BUDGET_MS`,
`AI_SEARCH_TIMEOUT_MS`, `AI_MAX_LINKS_PER_REPLY` (each clamped to a sane range, so a typo cannot disable the guard).

The default model identifier is now **`gemini-2.0-flash`**. Earlier builds seeded
`gemini-4-hydrogen`, which is not a real Gemini model — every request failed and the UI showed
*“The assistant is temporarily unavailable”*. (A name may also be retired *after* it was seeded — the API then
replies `404 … no longer available`; that is why the listed models are tried before the configured ones.)

### Campaign website first

Every question goes through `retrieveSiteContext()` **before** any provider is contacted, so the assistant
searches the whole campaign website before it looks at the open web:

1. **Keyword extraction** — `extractSiteSearchTerms()` drops ~190 stopwords, strips possessives and keeps
   years, so *“What has Governor Alia done about water supply in Gboko?”* becomes
   `governor, alia, water, supply, gboko`.
2. **Whole-site search** — those keywords (plus singular/plural variants and the untokenised phrase) are
   matched with `LIKE` across **about sections, manifesto sectors, scorecard publications *and their page
   captions*, news posts, media-library items, campaign events and the site settings** (contact email/phone,
   address, slogans, social links). Up to 40 candidates per model, capped at 14 excerpts / 10 000 characters.
   Credential-like settings (passwords, tokens, SMTP, e-mail templates) are never included.
3. **Ranking** — each candidate scores one point per matched keyword; only scoring rows are kept and they are
   sorted strongest-first, each with its deep link (`/about#section-health`, `/manifesto#sector-health`,
   `/scorecard`, `/media`, `/`).
4. **Site map** — `buildSiteIndex()` adds a compact catalogue (page list, sector names, publication titles,
   latest headlines, media count, upcoming events), cached for 60 s, so the assistant can still point to
   content whose wording differs from the question.

`shouldUseExternalSearch()` then decides whether the open web is consulted at all:

| Situation | Web search |
|---|---|
| *Web search* toggle off in **Admin → AI Assistant** | never |
| No campaign page matched (`strength: none`) | yes |
| Only a thin match (`strength: weak`) | yes |
| Strong match, ordinary question | **skipped** — the site answers |
| Strong match, but the question asks for the *latest*, *other sources*, *comparison*, *critics*, *polls*, … | yes, then compared |

The prompt (`buildGroundedPrompt()`) orders the material **CAMPAIGN WEBSITE CONTENT → SITE MAP → EXTERNAL
WEB RESULTS → question** and carries the SEARCH ORDER rules: answer from the site first, reach for the web
only when the site cannot answer, and where both cover the same point *compare them* — state whether they
agree, prefer the campaign version and flag any difference with its source. When no web search was run the
model is told explicitly and must not speculate beyond the site. Every answer logs
`[AI] Context for "…": site=strong (4 item(s)/3 term(s)), web=skipped` so the decision is visible in
`stderr.log`.

Citations are **absolute**: `absoluteUrl()` prefixes every source line and the site map with `APP_URL`
(`https://yes-father.com`), and rule 5 of `buildGroundedPrompt()` plus the system prompt require the model to
print complete URLs — never a bare path such as `/about`.

### Chat window behaviour

- **No `yf-msg__meta`.** The old “via provider · model” line was removed completely; each bubble now ends
  with the exact time the message was sent (user) or received (assistant/error), formatted in **GMT+1** with
  `Intl.DateTimeFormat(..., { timeZone: 'Africa/Lagos' })` and wrapped in a `<time datetime="…">` element.
  Messages from an earlier day are prefixed with the date (`06 Dec, 14:32 GMT+1`).


### Live web search providers

`externalWebSearch()` is provider-agnostic and tries, in order:

1. **Tavily** — used automatically when `TAVILY_API_KEY` is set (`POST https://api.tavily.com/search`,
   `Authorization: Bearer …`, 5 results, 10 s timeout, logged as `[TAVILY] …`).
2. **SearXNG** — the existing `WEB_SEARCH_ENDPOINT` / `WEB_SEARCH_API_KEY` instance, used when Tavily is
   not configured or returns nothing (`[SEARCH] Tavily returned nothing — falling back to SearXNG.`).

Both produce the same plain-text result block, so the prompt builder and the *Web search* toggle in
**Admin → AI Assistant** behave identically with either provider (or both).

> The `tvly` CLI is a separate tool for agents; the website does **not** need it — only
> `TAVILY_API_KEY` in `.env` is required.

- **First-choice model:** `gemini-4-hydrogen` — verified against a live key (`generateContent` → HTTP 200,
  reply `"OK"`), through both the REST endpoint and the `@google/generative-ai` SDK path the app uses.
  The model is stored in the database and edited in **Admin → AI Assistant**; `GEMINI_PRIMARY_MODEL` in
  `.env` is honoured as an override unless it names a retired model.
- **Model discovery:** `listGeminiModels()` / `listGroqModels()` ask each provider which models the key can
  actually use (cached 10 min, logged as `[AI] Discovered Gemini models: …`). A retired model name can
  therefore never take the assistant down: the configured chain runs first, then the discovered models
  (`gemini-3.8-flash`, `gemini-3.7-flash`, … ranked newest-flash-first, capped at 6 Gemini / 4 Groq attempts).
- **Self-repair:** on boot `repairAiModelConfig()` replaces an empty or retired `geminiPrimaryModel`
  (`gemini-1.x`, `gemini-2.0-flash`) with `gemini-4-hydrogen`, and clears retired fallback/Groq lists —
  logged as `[AI] Gemini primary model "gemini-2.0-flash" is retired — using "gemini-4-hydrogen" first.`
- **Startup probe:** `probeAiProviders()` lists the models your `GEMINI_API_KEY` can see, reports whether the
  configured primary model is among them, and logs the best chat model it found.
- **Test button:** *Admin → AI Assistant → **Test AI connection*** tries the configured model and then the
  discovered ones and flashes the exact result/error for Gemini and Groq.
- A `503` from `/api/ai/chat` always means *every* provider failed; the `[AI] … failed:` lines in
  `stderr.log` name the model and the provider's own reason (e.g. `404 … no longer available`).

## Scorecard: publications → projects, teaser, filters and comments

**Structure.** A *publication* is a container; everything inside it is a **project** (the old "pages"
language is gone from the admin and the public site). Open a publication in
**Admin → Scorecard** to reveal its projects: each card has *Edit project*, *Teaser*, *Show/Hide* and
*Delete*, plus a **Comments** drawer for moderation. “+ Add project to this publication” sits at the bottom
of the same card, so projects are never created outside a publication.

- **Publications** have title, description, cover image, sort order, publish state and a
  **Show on the home-scorecard teaser** tick. *Edit publication details* and *Delete publication* (which
  removes its projects, their files and their comments) live in the publication header.
- **The `edition` field is gone** from the create/edit forms and from every public view; the column is left
  in the table so existing rows keep loading, but nothing reads or writes it.
- **Projects** carry title, caption, full description (rich text), sector, location, date, media
  (image/video/document — images get an automatic WebP thumbnail), publish state and the same teaser tick.
  The project dialog’s description (`.proj-modal__desc`) is **justified** (`text-align:justify`,
  `text-align-last:left`) so long copy reads as an even block next to the media.
- New columns (`scorecard_publications.show_on_teaser`, `scorecard_pages.show_on_teaser`) are added on boot
  by `runSafeMigrations()`; the new `scorecard_project_comments` table is created by `sequelize.sync()`.

**Home teaser.** `/` queries `showOnTeaser` projects (published, with media) and publications (published,
with a cover), then renders them in `.teaser-fold` — a stacked card that **flips like a book page**
(`transform-origin:left center` + `rotateY`, `.is-leaving` for the outgoing leaf) every 4.2 s, showing only
the media file and its caption. Hovering or focusing pauses it, dots jump to a slide, and
`prefers-reduced-motion` disables the rotation. If nothing is ticked the old decorative book preview is
shown instead.

**Public scorecard page.** Every published project becomes a card with its media inline: images open the
detail dialog, **videos have native controls** (play, seek, fullscreen), documents link to the file.
*View details* opens a `:target` dialog (`#project-<id>`) with the full description, meta badges, the
comment thread and the comment form — no JavaScript is needed for the dialog itself, and returning from a
posted comment re-opens the same dialog.

The toolbar above the grid combines:

| Control | Behaviour |
|---|---|
| search box | **fuzzy** matching — exact substrings score highest, otherwise a gapped subsequence match (`sch mak` finds “Model schools — Makurdi”); every token must match, ranked by score |
| All sectors / All years / All publications | seeded from the published data, stack with the search |
| sort | newest, oldest, title A–Z, sector A–Z (score order wins while a search is active) |
| reset + live count | clears everything and announces how many projects match |

**Comments.** Every project has a public thread (`POST /scorecard/project/:id/comment`) with a CSRF token,
a honeypot field and `COMMENT_RATE_LIMIT_MAX` (default 20/hour per IP). Comments appear in GMT+1 with the
author's name; e-mail addresses are stored but never rendered. Administrators can **hide** a comment
(it stays in the table, greyed out, with an *Unhide* button) or delete it outright; a hidden comment and
its count are excluded from the public page.

## Manifesto sectors, home pillars and sector pages

The six “Vision for 2027–2031” cards on the home page are **not hard-coded** — they are the manifesto sectors.

- **Seeded once.** `seedDefaultManifestoSectors()` (called from `runSeeders()`) creates six published
  sectors with `findOrCreate` by slug: `agriculture-food-security`, `education`, `healthcare`,
  `infrastructure`, `security`, `youth-jobs`. Each has a name, icon, summary, full rich-text content
  (intro + “Commitments” list + scorecard note), sort order and publish state. Existing rows and admin edits
  are never overwritten; the boot log reads `[SEED] Manifesto sectors ready (n new, m existing).`
- **Editable in Admin → Manifesto:** name, icon, summary, feature image (upload or remove), full content
  (rich text), sort order and publish state. Every public surface below reads from that one record.
- **Home page:** cards are rendered from the published sectors (max 6, by sort order). Each shows the sector
  image (`imagePath`) or, until one is uploaded, a flag-coloured panel with the sector icon, plus the name,
  summary and “Read sector →”, linking to `/manifesto/<slug>`.
- **Manifesto page (`/manifesto`):** an aside with **tabs for every sector** — sticky dark panel on desktop,
  horizontally scrollable strip below 900 px — beside a card grid. Cards keep their legacy
  `id="sector-<slug>"` anchors so old links and bookmarks still work.
- **Sector detail page (`/manifesto/<slug>`, `views/public/manifesto-sector.ejs`):** hero with the name and
  summary, feature image, the complete content, the same tab aside with the active tab marked
  (`aria-current="page"`), previous/next navigation, a contact CTA and a standard **404** for unknown or
  unpublished slugs. The AI assistant now cites these pages (`/manifesto/<slug>`) in its source lines.

## Mobile filter sheets (scorecard, media, leadership)

On phones the filter controls on **/scorecard**, **/media** and **/leadership** no longer stack into a tall
block: one **⚙ Filters** button opens a bottom-sheet modal holding every control (search, selects, reset and
apply), with a sticky title bar and footer.

- **Desktop is unchanged.** Each toolbar is wrapped in `.filter-shell` + `.filter-sheet`, which are
  `display:contents` above 760 px — invisible to layout — so the search box, selects and buttons stay exactly
  where they were. The toggle, sheet header/footer and backdrop are `display:none` on desktop.
- **Below 760 px** the sheet is `position:fixed; bottom:0` (z-index 1410, backdrop 1400), locks page scroll
  (`body.is-filter-open`) and closes on ✕, the backdrop, `Cancel`/`Show results`, `Esc`, or when the viewport
  grows back to the desktop layout.
- The button carries a **red count badge** with the number of active filters (empty “All …” selects and the
  sort order are not counted). Scorecard filters apply live, so picking a select there closes the sheet;
  media and leadership submit with **Apply filters**.
- The inline submit/action rows (`.filter-inline-submit`, `.filter-inline-actions`) are hidden below 760 px
  only, so nothing is duplicated. Markup: `views/public/scorecard.ejs`, `media.ejs`, `leadership.ejs`;
  CSS + behaviour: `views/partials/public-footer.ejs`.
- **Leadership level tabs** (State / Zonal / LGAs / Wards / Polling Agents) are *inside* the sheet on mobile —
  the sheet is the single filter entry point there — and stay above the filter bar on desktop (the tab bar is
  the first child of `.filter-sheet`, which is `display:contents` above 760 px).

## Search suggestions (live dropdown)

Every public search box (**/media**, **/leadership**, **/scorecard**) opens a dropdown of the closest matches
while the visitor types — **restricted to that page's own content**, so an article never suggests a manifesto
sector and an official search never suggests a media file.

- **Endpoint:** `GET /api/search/suggest?scope=<page>&q=…` → `{ query, scope, results: [{ type, title, meta, url }] }`,
  at most 8 results, ranked by token matches (a title that *starts with* the query wins over a body match).
  `scope` is required — one of `manifesto`, `leadership`, `scorecard`, `media`, `about`; a missing/unknown scope
  returns `[]`, and queries shorter than **two characters** never search. `suggestLimiter` allows 90 requests/
  minute per IP on top of the global limiter; the client debounces 280 ms, aborts superseded requests and caches
  answers per `scope|query`, so typing stays cheap.
- **Sources (published rows only, one per page):** media items → `/media?q=<title>`;
  leadership officials → `/leadership?scope=<level>&q=<name>`; scorecard projects →
  `/scorecard#project-<id>` (opens the project dialog); manifesto sectors → `/manifesto/<slug>`;
  biography sections → `/about#section-<key>`.
- **UI:** each input declares its page with `data-suggest-scope` (the script also falls back to the URL path),
  and results are labelled with a type pill, title and a one-line meta. Keyboard support (`↑`, `↓`, `Enter`
  opens the highlighted match, `Esc` closes), `role="combobox"/"listbox"` + `aria-activedescendant`, closes on
  outside click/blur, and shows “No matches for …” when nothing is found. The styles and script live in
  `views/partials/public-footer.ejs` (`.suggest*`), so any new `input[type="search"]` on those pages is wired
  automatically.

## Election results & the situation room

The whole election workflow lives in one admin group (**Admin → Election**) and one public page
(**/live**, with three tabs on a single horizontal line: **Live Stream · Live Results · Past Results**).

### Constituency settings (`/admin/election/constituencies`)

One generic `constituencies` table models the Nigerian electoral tree:

```
State → Senatorial Zone → { National Assembly Constituency, LGA }
LGA → State Constituency → Ward → Polling Unit
```

- Every row has `level`, `parentId`, `name`, optional `code`, sort order and an active flag; the admin page
  filters by level and creates/edits/deletes entries, refusing to delete a node that still has children or
  election records.
- The campaign state is seeded once (`seedElectionBaseline()` → “Benue State”, `[SEED] Election constituency
  tree ready`), so the administration can start adding zones immediately.
- **Every form on the site uses these names in dependent dropdowns** (`views/partials/election-filters.ejs`
  + `election-cascade.ejs`, fed by `GET /api/election/children?parentId=…`): choosing a senatorial zone only
  offers *its* LGAs and federal constituencies, choosing a ward only offers *its* polling units, and so on.
  The API validates the parent level, so a child can never be attached to the wrong branch.

### Agents (`/admin/election/agents`)

- Any administrator can be assigned to any level; an assignment covers **that constituency and everything
  beneath it** (assign a Ward → every polling unit in it).
- Agents sign in with their normal admin account and only see their own jurisdiction in the upload/incident
  cascades (`?scope=jurisdiction`), and the server re-checks the assignment on every submit.

### Uploading results (`/admin/election/upload`)

- Cascading jurisdiction selects → ballot accounting (registered, accredited, valid, rejected, total cast) →
  votes per party (APC, PDP, LP, NNPP, SDP, ADC, APGA, Others) → **result sheet** (image or PDF, 12 MB) and a
  comment. One row per polling unit; re-uploading replaces the figures, keeps the previous sheet unless a new
  one is attached, and resets the record to `submitted`.
- The ancestor ids (state → zone → federal → LGA → state constituency → ward → polling unit) are copied onto
  the row, so filtering/aggregation never has to walk the tree.

### Verification & publishing (`/admin/election/results`)

- Same cascade filters plus a status filter; each row offers **Verify**, **Publish / Unpublish**,
  **To Past / To live** and **Reject**; a bulk bar applies one action to *every* result matching the current
  filters (this is how the administration publishes “by state, zone, federal constituency, LGA, state
  constituency, ward or polling unit”).
- **Only published results are public.** `isPublished` + `status = published` gate the public queries; the
  `isFinal` flag moves a result from **Live Results** to **Past Results**.
- **CSV export** of the filtered set (`/admin/election/results/export.csv`).

### Public results (`/live?tab=results`, `/live?tab=past`)

- Stat cards: **leading party pie** (conic-gradient, no chart library), turnout %, polling units reported
  (against the units in the selected scope), valid-vote rate and ballot accounting.
- Party leaderboard bars, searchable polling-unit table (leading party, party votes, valid, rejected, sheet
  link) and the same seven-level cascade filters.
- **Live updates:** the page polls `/api/live/results` every 25 s and reloads the moment a newer result is
  published (a red “Live” chip shows the last update).

### Situation room (`/admin/election/incidents`)

- Agents file an incident (`/admin/election/incidents/new`) with place, category, severity, title, description
  and photo evidence. Filing triggers an immediate alert: dashboard badge + an
  `election_incident_alert` e-mail to every administrator holding `election.view` (fire-and-forget, so a slow
  mail server never blocks the agent).
- The room lists incidents with severity colouring and **Acknowledge / Resolve / Reopen** actions; the
  dashboard counts open, acknowledged and critical incidents.

### Dashboard (`/admin/election`)

Polling units, published/awaiting-verification/rejected counts, turnout, leading party, per-zone progress,
latest uploads and open incidents. `/admin/api/election/summary` feeds a 15 s poller, so **the dashboard
updates automatically as agents upload** — no page reload.

### Permissions

`election.view`, `.constituencies`, `.agents`, `.upload`, `.verify`, `.publish`, `.incidents`, plus an
**Election Officer** role (dashboard + election + profile). Agents normally receive only
`election.view` + `election.upload`.

### Tables

`constituencies`, `constituency_agents`, `election_results`, `election_incidents` (created by
`sequelize.sync()`); result sheets/photos live in `public/uploads/results`.

## Search-engine optimisation (SEO)

- **Keywords.** `SEO_KEYWORDS` in `app.js` holds **73** curated phrases — including the campaign's headline
  phrases *“best governor in Nigeria”* and *“best governor in the history of Benue State”* — plus candidate,
  party, office, policy-sector and Benue geography terms (Makurdi, Gboko, Otukpo, Katsina-Ala, Vandeikya,
  Guma, Zone A/B/C, Tiv, Idoma…). They are emitted as `<meta name="keywords">` on every public page, extended
  per page (sector names, leadership terms, scorecard terms) and reused in the structured data.
- **Per-page metadata.** `buildSeoLocals()` runs on every request (canonical URL, robots, image, keywords,
  locale) and each public route refines it with
  `applySeo({ title, description, keywords, image, type, jsonLd })`:
  - a unique `<title>` and `<meta name="description">` per page (no duplicated brand text);
  - `<link rel="canonical">` pointing at the page's own absolute URL;
  - Open Graph (`og:type`, `og:site_name`, `og:locale`, `og:title`, `og:description`, `og:url`, `og:image`,
    `og:image:alt`) and `twitter:card=summary_large_image` (title/description/image/alt);
  - local-SEO signals: `geo.region=NG-BE`, `geo.placename`, `geo.position`, `ICBM`;
  - `<link rel="sitemap">` for crawler discovery.
- **Structured data (JSON-LD).** Every page ships a `@graph` with `WebSite`, the campaign `Organization`
  (address, e-mail, area served, social profiles when configured) and the candidate `Person`
  (Hyacinth Iormem Alia, Executive Governor of Benue State). On top of that: `WebPage` on the home page,
  `AboutPage` on /about, `CollectionPage` + `ItemList` on /manifesto, /leadership, /scorecard and /live,
  `ContactPage` with a `ContactPoint` on /contact, and `Article` + `BreadcrumbList` on every
  `/manifesto/<slug>` page.
- **Indexing rules.** Public pages are
  `index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1`; `/admin*`, `/account`,
  `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password` and **every error page** are
  `noindex, nofollow`.
- **`/robots.txt`** (generated, cached one day) allows crawling, disallows the private areas and `/api/`, and
  advertises the sitemap. **`/sitemap.xml`** (generated from live data, cached one hour) lists all eight
  public pages plus every published manifesto sector, each with `<lastmod>`, `<changefreq>`, `<priority>` and
  `<image:image>` entries — publish a sector and it is in the sitemap immediately.
- **Google Search.** Verify the domain in Google Search Console once, then submit
  `https://yes-father.com/sitemap.xml` (Sitemaps → Add a new sitemap); it is re-fetched automatically.
  `robots.txt` already points at it and the `<link rel="sitemap">` tag helps other crawlers find it.

## Browser console messages that do not come from this site

Some messages are produced by the **browser**, not by the campaign site, and cannot be fixed in the code:

| Message | Who emits it | Impact |
| --- | --- | --- |
| `OTS parsing error: Size of decompressed WOFF 2.0 is less than compressed size` (`normal?lang=auto`) | Chrome’s built-in translation, which injects Google Translate assets and decodes a WOFF2 font | None — a font-decode notice from an injected stylesheet |
| `The powerPreference option is currently ignored when calling requestAdapter() on Windows` and `No available adapters` | Chrome’s on-device AI / translation pipeline asking for a **WebGPU** adapter (it lights up on pages with text inputs, e.g. the contact form) | None — it only means no WebGPU adapter is available |

The site itself ships **no** WebGPU, translation or font-decoding code: the only third-party requests are the
Google Fonts stylesheet and, on `/contact`, `challenges.cloudflare.com/turnstile/v0/api.js` (verified: that
file contains no `requestAdapter`, `powerPreference` or `lang=auto`). To confirm, open the same page in a
fresh profile with Chrome’s “Translation”/“Help me write” features disabled — the messages disappear.
If you would rather stop Chrome from offering to translate the site at all, add
`<meta name="google" content="notranslate">` to `views/partials/public-header.ejs`; it is intentionally **not**
set, so supporters can still translate the site.

## Campaign leadership directory

`/leadership` is a DB-driven directory of campaign officials, ordered by the **hierarchy position** the
administration assigns.

- **Model.** `LeadershipOfficial` → table `leadership_officials`: `fullName`, `designation`,
  `scope` (`state` | `zonal` | `lga` | `ward` | `polling_unit`), `zone`, `lga`, `ward`, `pollingUnit`,
  `phone`, `email`, `imagePath`, `sortOrder` (= hierarchy position, lower first) and `isPublished`.
  The table is created by the normal `sequelize.sync()` boot; no manual migration is needed.
- **Public page (`views/public/leadership.ejs`).** **State officials are shown by default.** Level tabs
  (State / Zonal / LGAs / Wards / Polling Units, each with a live count) sit above a filter bar with a
  free-text search (name, designation, zone, LGA, ward, polling unit, phone, e-mail — every token must match)
  and `zone` / `lga` / `ward` / `polling_unit` selects built from the values actually stored. Filters are
  plain GET parameters, so the page works without JavaScript, is linkable and is crawlable:
  `/leadership?scope=ward&lga=Gboko&q=agent`. Unknown values simply return the empty state.
- **Cards** show the portrait (or the official's initials on a green gradient), the hierarchy number, the
  designation pill, the full name, the zone/LGA/ward/polling-unit line and `tel:` / `mailto:` contact links.
  The page hero is white-on-flag like every other page (`.page-hero h1{color:#fff}`), and below 760 px the
  level tabs move inside the ⚙ Filters sheet so the page opens straight onto the cards.
- **Admin → Leadership (`/admin/leadership`, `views/admin/leadership-manager.ejs`).** One create form plus a
  grouped list (State, Zonal, LGA, Ward, Polling Unit) where each official can be edited, hidden/shown or
  deleted; photos upload through the shared content-uploader and are removed with the record.
- **Permissions.** The `leadership` module ships `view`, `create`, `edit`, `delete` and `publish`; the Super
  Admin role receives all five and Content Editor gets them too. The public page is open, every admin route is
  guarded by `requireAdmin` + `requirePermission('leadership.*')`, and the sidebar/quick actions only show the
  entry to roles that hold the module.

## Home hero layout

- **Lede line breaks.** The hero copy is rendered as six deliberate lines:
  `Official campaign home` / `for the re-election of` / **`His Excellency,`** / **`Reverend Father Dr`** /
  **`Hyacinth Iormem Alia`** / `Executive Governor of Benue State.` The two middle lines live in
  `<span class="hero__lede-accent">` and get their own style — 900 weight, uppercase, letter-spaced and
  **flag blue `#57C8FD`** with a soft glow — so the title stands out from the white body text.
  The candidate’s name sits in `<span class="hero__lede-name">`: a **red flag panel**
  (`linear-gradient(135deg,#ba0606,#ED1111)`), 900 weight at `1.14em`, white type and a red glow, so it is the
  single heaviest element in the hero.
- **Scale.** The copy is deliberately large and heavy: `.hero__brand` `clamp(2.2rem, 6.2vw, 3.6rem)`/900,
  `.hero__title-sub` `clamp(1rem, 2vw, 1.22rem)`/800 and `.hero__lede` `1.2rem`/600 (mobile keeps
  `.8rem`/600 so it stays bold but fits).
- `.hero__lede` → `.hero__actions` → `.hero__meta` are stacked with **~0.2 rem** between them on screens
  ≤ 820 px. (The home page used to re-apply 2 rem / 2.5 rem desktop margins *after* the shared stylesheet,
  which is why the gaps survived on mobile; those rules now use tight values and the mobile block wins.)
- **Mobile action buttons** are one step larger and heavier: `.hero__actions .btn` → `font-size:.74rem`,
  `padding:.44rem .3rem`, `font-weight:800` (was `.64rem` / 600-weight).
- Only **two** meta items remain: **2023–2027** (Governance Record) and **2027–2031** (Second Term Vision).
  They sit on a single row that can never wrap — `.hero__meta{flex-wrap:nowrap}` and
  `white-space:nowrap` on both the label and the caption — so each date stays on one horizontal line at any
  screen width. The “Benue State / Federal Republic of Nigeria” item was removed.
- The home credit is **centred** below the copy (`margin:.75rem auto 0`, `align-items:center`,
  `text-align:center`) on every screen size; page heroes keep the pinned, bottom-centred variant.

### Hero media frame

- The stage is **taller than before** (`--hero-ratio:3/4` instead of the old `4/5`; desktop cap raised from
  420 px to **440 px**; mobile `4/3` with `max-height:34svh` instead of the old `16/9` / 29svh).
- `home.ejs` measures each slide: a very tall picture grows the frame a little further (`--hero-ratio` is
  clamped between `2/3` and `3/4`), landscape pictures keep the base shape, and `object-fit:cover` fills the
  frame exactly.
- **The picture always fills the container.** The slider keeps the full column width (up to the 440 px cap)
  and the media is `display:block; width:100%; height:100%; object-fit:cover`, with `#04231a` behind it. The
  earlier `min(layout cap, natural image width)` `max-width` — which left an empty strip beside the picture
  on devices whose photo was narrower than the column — has been removed, so there is no dead space on the
  right (or anywhere else) at any screen size. The ratio is recomputed (debounced) on resize and on
  `load` / `loadedmetadata` / slide change.

## Brand wordmark

The campaign is written **“Yes, Father”** everywhere: `APP_NAME` (`.env` / `.env.example`), the public and
admin wordmarks, page titles, e-mail subjects and bodies, `package.json`, the favicon’s aria-label and the
stored `site_title` / template rows — `rebrandLegacyWordmark()` converts any legacy row on boot, replacing
only the brand token so admin-written copy is preserved. The header subtitle
(`Gov. H.I. Alia 2027–2031`) is **flag red `#ED1111` at 900 weight** with a touch of letter-spacing, so it
reads as a solid red line under the white wordmark.

## Hero credit line

Every hero carries `views/partials/hero-credit.ejs`:

```html
<span>Powered By:
  <a href="https://membertechnologies.com.ng" target="_blank" rel="noopener noreferrer">Member Technologies</a>
</span>
<a href="tel:+2348088198888">08088198888</a>
```

- **Placement.** Page heroes (About, Manifesto, Scorecard, Media, Live, Contact, Account) keep the pinned
  variant — `position:absolute; bottom:.7rem` — so the title, lede and buttons never move; the hero reserves
  room with `:is(.hero,.page-hero):has(> .hero-credit){padding-bottom:5.2rem}`.
  The **home** hero passes `{ inline: true }`, so the credit sits in the normal flow **immediately below the
  `.hero__content` copy** (inside the glass card, after the 2023–2027 / 2027–2031 meta row).
- **Visibility.** A transparent panel (`rgba(4,26,18,.42)` + backdrop blur) with a **2 px red border**, white
  heavy type: “Powered By:” at `.95rem/700`, **Member Technologies** at `1.15rem/900` (linked), and the phone
  at **`1.3rem/900`**. On screens ≤ 640 px the same layout steps down to `.76rem` / `.95rem` / `1.02rem`, so
  desktop is always larger than mobile while both stay obviously bold.
- The phone is a `tel:` link (opens the dialler); both links are keyboard-accessible with a white focus ring.

## Transactional e-mail templates

Every message uses **one branded, table-based layout** (inline styles only, so Gmail, Outlook and Apple Mail
render it identically) built by `emailTemplate()` in `app.js`:

- **Header** — the campaign favicon (`{{appUrl}}/favicon.png`, absolute URL) above the **Yes, Father** title
  and the “Campaign 2027–2031” strapline on the flag-green band.
- **Body** — white card with a bold heading, the copy, optional light-green callout panels (`emailPanel()`)
  and a **centred, rounded action button** (`emailButton()`, with a danger variant for security mails).
- **Footer** — campaign name, office address, deep links (Manifesto · Scorecard · Leadership · Media ·
  Contact) and the monitored campaign mailbox.

**Links are always absolute deep links** — `{{appUrl}}/manifesto`, `{{verifyUrl}}`, `{{loginUrl}}`,
`{{accountUrl}}`, `{{scorecardUrl}}`, `{{eventUrl}}` (`…/#events`) … never a bare domain. `sendTemplatedEmail()`
merges `mailVariables()` into every send, so a template can never render an unresolved or relative link.

**Mailboxes.** `no-reply@yes-father.com` (`MAIL_FROM_ADDRESS`) is used **only as the sender** for automation.
Anything a human might answer shows the monitored mailbox — `CAMPAIGN_EMAIL`, default
`campaign@yes-father.com` — inside the body (`{{campaignEmail}}`) and as the message **Reply-To**.

`seedDefaultEmailTemplates()` (re)creates every template on boot with `findOrCreate`, and the admin can edit
them under **Admin → Email Settings**. `upgradeEmailTemplates()` moves an existing install onto the branded
layout: a stored body without the `<!--yf-email-v2-->` marker is replaced by the default design (and the
welcome subject is normalised), while later admin edits are preserved because the marker travels with the body.
The boot log reads `[SEED] Branded e-mail layout applied to n template(s).`

| Template key | Sent when | Main variables |
|---|---|---|
| `verify_email` | registration (address confirmation link) | `fullName`, `verifyUrl` |
| `welcome_supporter` | registration — **signup welcome** | `fullName`, `loginUrl`, `accountUrl`, `manifestoUrl`, `scorecardUrl`, `leadershipUrl`, `mediaUrl` |
| `login_notice` | successful supporter sign-in | `fullName`, `loginTime` (GMT+1), `ipAddress`, `accountUrl` |
| `failed_login_alert` | wrong password (supporter **and** admin) | `fullName`, `loginTime`, `ipAddress`, `attempts`, `lockNote`, `resetUrl` |
| `reset_password` | “forgot password” request | `fullName`, `resetUrl` |
| `password_changed` | password reset **or** change (account and admin profile) | `fullName`, `changeTime`, `loginUrl` |
| `event_published` | an event is published (create or toggle) — sent to **every active supporter** | `fullName`, `eventTitle`, `eventDate`, `eventLocation`, `eventDescription`, `eventUrl` |
| `contact_acknowledgement` / `admin_new_contact` | public contact form | `fullName`, `subject`, `message`, `scorecardUrl`, `adminContactUrl` |
| `contact_reply` | admin replies to a contact message | `replyMessage`, `originalMessage` |
| `election_incident_alert` | an agent files an election incident (sent to every administrator with `election.view`) | `incidentTitle`, `incidentSeverity`, `incidentCategory`, `incidentPlace`, `incidentDescription`, `incidentUrl` |

The **welcome subject** is exactly `Welcome to the "Yes, Father" Movement, {{fullName}}`.

Notes:
- All timestamps are formatted in **GMT+1** (`Africa/Lagos`).
- Sign-in notices are fire-and-forget and the event announcement runs in the background with an overlap
  guard, so a slow mail server never delays a login or an admin action. The announcement loops over
  `users.isActive` in batches of up to 2 000 and logs `[EMAIL] Event "…" announced to n/m supporter(s)`.
- The mailer only needs `SMTP_HOST`; `SMTP_USER`/`SMTP_PASSWORD` are optional for a local catcher such as
  Mailpit but **required for a remote server** (`yes-father.com:465`, `SMTP_SECURE=true`). If a remote host is
  configured without credentials, the app logs a clear `[EMAIL]` warning at boot instead of failing silently.

## Live streaming

Create a stream at `/admin/live` and paste either the 11-character YouTube video ID or a full
YouTube link (the server normalises `watch?v=`, `youtu.be/`, `/embed/`, `/live/`, `/shorts/` and
Studio `/video/<id>/edit` URLs). While `status = live` and `isPublic = true`, `/live` embeds
`https://www.youtube.com/embed/<id>`. Make sure the video allows embedding.

## Local development with Laragon (MySQL + Mailpit) and the test suite

The suite runs against the **real** Laragon stack — MySQL on `127.0.0.1:3306` and Mailpit
(SMTP `1025`, web UI `http://127.0.0.1:8025`) — with no mocks.

`.env` values that must match a local Laragon run:

| Variable | Local value | Why |
|---|---|---|
| `NODE_ENV` | `development` | `production` marks the session cookie `Secure`, so login and CSRF fail over plain http |
| `APP_URL` | `http://localhost:3000` | used for absolute links in e-mails and in AI citations |
| `DB_USER` / `DB_PASSWORD` | `root` / *(empty)* | Laragon's default MySQL account; the database is created on demand |
| `SMTP_HOST` / `SMTP_PORT` | `127.0.0.1` / `1025` | Mailpit. Only `SMTP_HOST` is required — `SMTP_USER`/`SMTP_PASSWORD` may stay empty (unauthenticated catcher) |
| `MAIL_FROM_ADDRESS` | e.g. `no-reply@yes-father.test` | the mailer always needs a From address |
| `SESSION_SECRET` | 64 hex chars | the placeholder value is rejected by the suite |
| `SUPER_ADMIN_PASSWORD` | a real password | used to seed the super admin and to sign in during the tests |
| `UPLOAD_MAX_SIZE_MB` | `100` | keeps the admin hints and multer limits in step |

> A production `.env` uses `NODE_ENV=production`, `APP_URL=https://yes-father.com`, a dedicated MySQL
> user and real SMTP credentials. Never deploy the local file.

> The repository's `.env` points at the production mail server (`SMTP_HOST=yes-father.com`, port `465`,
> `SMTP_SECURE=true`). `npm test` overrides `SMTP_*` to the Mailpit catcher on `127.0.0.1:1025`, so the suite
> never sends real mail; fill in `SMTP_USER`/`SMTP_PASSWORD` before sending from the app itself.

Turnstile cannot render on `localhost` with production keys, so disable it once for local use
(**Admin → Security**, or run this in the database):

```sql
UPDATE site_settings SET value = 'false' WHERE `key` = 'turnstile_enabled';
```

### Running the tests

```bash
npm install
npm test              # node --test tests/  (19 checks)
npm run test:config   # configuration + Laragon services only
```

- `tests/config.test.js` — `package.json` scripts/dependencies, `.env` keys **and key names**
  (`SMTP_PASSWORD`, not the legacy `SMTP_PASS`), the from-address/session secret, MySQL connectivity,
  the full schema (including `scorecard_project_comments` and both `show_on_teaser` columns), the seeded
  super administrator, and both Mailpit endpoints.
- `tests/app.test.js` — boots `app.js` on port **3100** and asserts: `/healthz` (revision + `database:
  connected`), every public page, the hero credit on each hero, the absence of `yf-msg__meta` and presence
  of the GMT+1 timestamp, admin protection, the AI endpoint's validation, the contact form (invalid e-mail
  rejected → valid submission stored → acknowledgement e-mail found in Mailpit), the scorecard comment
  thread (post → visible → hidden), and an admin sign-in that reaches the dashboard.

Every row the tests create is deleted again, and the app is spawned with empty `TURNSTILE_*` keys so the
suite never depends on Cloudflare.

### Known dependency advisories

`npm audit --omit=dev` currently reports 10 advisories (2 low, 6 moderate, 2 high). None of them can be
fixed without a **semver-major** upgrade (`nodemailer` 7, `sharp` 0.34, `uuid` 13, `googleapis` 17x and
`sequelize` 7 — still beta), so `npm audit fix` leaves them in place by design. `csurf` is deprecated
upstream (low severity, transitive `cookie`). Treat these upgrades as a dedicated change and let
`npm test` prove the app still works afterwards.


## Documentation

Per-task write-ups live in the project root as `RESULT-YYYY-MM-DD-<topic>.md`:

- `RESULT-2026-12-04-site-not-loading.md` — DNS/hosting diagnosis for `wmca.online` and the new
  `stderr.log` logging, `/healthz` endpoint and startup diagnostics.
- `RESULT-2026-12-04-wmca-online-directory-listing.md` — "Index of /" on LiteSpeed/cPanel: the Node
  app must be registered via *Setup Node.js App*; adds Passenger socket-`PORT` support and `.htaccess`.
- `RESULT-2026-12-04-503-super-admin-and-csp-turnstile.md` — 503 from a fatal super-admin seed, CSP
  `script-src-attr` violations from inline handlers, Turnstile hostname mismatch, missing favicon/avatar.
- `RESULT-2026-12-04-seeding-registration-ui-overhaul.md` — self-healing schema/seed bootstrap,
  no-verification registration with optional VIN, compact/branded public UI, background images,
  compression and caching.
- `RESULT-2026-12-04-git-pull-package-lock-conflict.md` — why cPanel "Update from Remote" aborted on
  `package-lock.json`, and how the lockfile is now handled for shared hosting.
- `RESULT-2026-12-04-admin-login-and-nav-brand.md` — admin sign-in diagnostics, `isActive` check,
  `SUPER_ADMIN_RESET_PASSWORD` recovery flag, `scripts/set-admin-password.js`, and the exact-width
  solid-colour header wordmark.
- `RESULT-2026-12-04-supporter-vs-admin-login-and-cta-colour.md` — why the "invalid email or password"
  message meant the supporter form was used, cross-form diagnostics, and the white CTA label fix.
- `RESULT-2026-12-04-ai-config-csrf-403-and-error-page-crash.md` — multipart forms could never pass
  CSRF (AI config, media, scorecard, avatar) and the error page crashed on missing locals.
- `RESULT-2026-12-04-error-page-hardening-and-revision-marker.md` — standalone error pages, default
  view locals, `renderErrorSafely()`, and the `APP_REVISION` build marker on `/healthz`.
- `RESULT-2026-12-04-site-settings-and-content-media.md` — Website Config values now render on the
  public site, and news/manifesto/scorecard/events accept and display image attachments.
- `RESULT-2026-12-05-theme-hero-ai-and-portrait.md` — green/#ba0606/#03a9fc palette, hero artwork +
  ribbons + one-line actions, favicon/brand image, hero-portrait upload, and the AI assistant fix
  (invalid `gemini-4-hydrogen` model, self-repair, startup probe, connection tester).
- `RESULT-2026-12-05-hero-redesign-and-slideshow.md` — banner-style hero (ribbons, dots, beams, crowd),
  separate desktop/mobile layouts, shared page-hero/auth artwork, vibrant eyebrow, and the 3-second
  caption/description slideshow with silent autoplay video.
- `RESULT-2026-12-05-tavily-agent-setup.md` — Tavily CLI preflight/install, authentication blocker, and
  the live-web-search integration (Tavily primary, SearXNG fallback).
- `RESULT-2026-12-05-git-pull-local-changes-conflict.md` — why a cPanel pull aborts on a modified
  tracked file, the four ways to unblock it, and the `.gitattributes` + `safe-pull.sh` guard.

## License

Proprietary — all rights reserved. Not for public redistribution.
