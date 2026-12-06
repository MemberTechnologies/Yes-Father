# Chat timestamps, absolute citations, hero credit line and the scorecard restructure

Date: 2026-12-06 · Revision `2026-12-06-r13`

## 1. Chat window: `yf-msg__meta` removed, GMT+1 timestamps

- `yf-msg__meta` (the “via gemini · model” line) is **gone** — CSS, DOM and the `meta` argument of
  `appendMessage()` were all deleted.
- Every bubble now ends with a `<time class="yf-msg__time" datetime="…">` showing the exact send/receive time
  in **GMT+1** (`Africa/Lagos` has no DST, so the offset is constant):
  `Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Lagos' })`.
  Messages from an earlier calendar day are prefixed with `06 Dec, `; the tooltip shows the full local
  timestamp. User bubbles right-align the time, assistant/error bubbles use the muted ink colour.
- The welcome message, replies and errors all use the same path, so no message can appear without a time.

## 2. The assistant always writes full URLs

- `absoluteUrl(target, baseUrl)` joins a campaign path with `APP_URL` (falling back to the request host) and
  leaves genuine external URLs untouched.
- `retrieveSiteContext()` now emits `Source: https://yes-father.com/about#section-health` instead of
  `/about#section-health`; `buildSiteIndex()` lists every page, sector, publication, headline and event with
  its absolute URL (cache keyed by base URL so a domain change invalidates it).
- `buildGroundedPrompt()` gained **rule 5**: *“When you mention a campaign page, a project, a post or an
  external source, ALWAYS write the full URL including the scheme and domain (for example
  https://yes-father.com/about — never a bare path such as /about).”* The system prompt carries the same
  instruction, so even a model that ignores the user turn cannot produce `/scorecard`.

## 3. Hero credit on every page

`views/partials/hero-credit.ejs` is included by the home hero and all seven page heroes:

```html
<span class="hero-credit__by">Powered By: <strong>Membertechnologies</strong></span>
<a class="hero-credit__phone" href="tel:+2348088198888">08088198888</a>
```

- `position:absolute; left:0; right:0; bottom:.45rem` inside the hero → **it cannot move the title, lede or
  buttons**, which is what the brief asked for.
- The phone number is bold, underlined and a `tel:` link (opens the dialler); keyboard focus gets a white
  outline. Text is white with a soft shadow so it stays readable over the flag bands.
- `:is(.hero,.page-hero):has(> .hero-credit){padding-bottom:3.1rem}` reserves the room so the line never
  overlaps the glass panel; browsers without `:has()` simply overlay it on the existing padding.

## 4. Scorecard: publications → projects, teaser, filters, comments

**Model / schema** (additive, no destructive migration):

| Change | Detail |
|---|---|
| `scorecard_publications.show_on_teaser` | boolean, added by `runSafeMigrations()` |
| `scorecard_pages.show_on_teaser` | boolean, added by `runSafeMigrations()` |
| `scorecard_project_comments` | new table (`db.ScorecardProjectComment`): projectId, authorName, authorEmail, body, isHidden, ipHash |
| `edition` | no longer read or written anywhere; the column stays for old rows |

**Routes**

| Route | Purpose |
|---|---|
| `POST /admin/scorecard/publication` | create (no edition, `showOnTeaser` supported) |
| `POST /admin/scorecard/publication/:id/edit` | edit title, description, sort order, teaser |
| `POST /admin/scorecard/publication/:id/delete` | delete publication + its projects, files and comments |
| `POST /admin/scorecard/publication/:id/toggle-teaser` | teaser tick |
| `POST /admin/scorecard/:id/page` | add a **project** inside a publication (returns `#pub-<id>`) |
| `POST /admin/scorecard/page/:pageId/edit` | edit a project, optionally replace its media (old file removed) |
| `POST /admin/scorecard/page/:pageId/delete` | delete a project, its files and its comments |
| `POST /admin/scorecard/page/:pageId/toggle-teaser` · `/toggle-publish` | per-project ticks |
| `POST /admin/scorecard/comment/:commentId/hide` · `/delete` | moderation (hide keeps the row) |
| `POST /scorecard/project/:id/comment` | public thread, `commentLimiter`, CSRF, honeypot |

**Admin UI** (`views/admin/scorecard-manager.ejs`, rewritten): every publication is a `<details>` card with
badges (Published/Draft, On teaser/Teaser off, project count), a toolbar (cover upload, publish, teaser,
delete), an inline *Edit publication details* form, a project grid (thumbnail, title, caption, badges,
comment count, Hide/Show, Teaser, Delete, *Edit project*, *Comments*) and a *+ Add project* form — projects
can only be created inside a publication. `edition` was removed from both forms.

**Home teaser** (`views/public/home.ejs`): `/` builds `scorecardTeaser` from ticked projects (with media) and
ticked publications (with a cover), then renders `.teaser-fold` — a book-page flip (`rotateY`,
`transform-origin:left center`, `.is-leaving` leaf) every 4.2 s showing only the image/video and its caption.
Hover/focus pauses, dots jump, `prefers-reduced-motion` disables rotation, and the decorative book preview
remains as the empty-state fallback.

**Public scorecard page** (`views/public/scorecard.ejs`, rewritten):

- toolbar: fuzzy search (substring first, then gapped subsequence, every token must match, ranked by score),
  sector / year / publication filters taken from the published data, four sort modes, reset and a live count;
- project cards render the media inline — images link to the detail dialog, **videos use native controls**
  (play, seek, fullscreen), documents link to the file;
- *View details* opens a `:target` dialog (`#project-<id>`) with the media, badges, full rich-text
  description, the conversation and the comment form — pure CSS, and a comment redirect re-opens it;
- the conversation lists author + GMT+1 time and a hidden-comment-free thread; the form posts with CSRF and
  a honeypot.

## 5. Verification

| Check | Result |
|---|---|
| `node --check app.js` | OK |
| `tmp-validate-round7.js` | **ALL CHECKS PASSED** — 45 templates compile, 5 inline scripts parse, no `yf-msg__meta`, GMT+1 present, `absoluteUrl` used for about/manifesto/scorecard + prompt rules, credit partial + 8 includes, teaser flags/comment model/migrations, all 10 new routes, admin has no `edition`, public view has search/filters/cards/dialogs/thread/fuzzy, home teaser flips, tag balance in both rewritten views |
| `node app.js` boot | `revision: '2026-12-06-r13'` (stops at `ECONNREFUSED …3306` locally, as always) |
| Deploy | `bash scripts/safe-pull.sh` → Restart app → `/healthz` shows `2026-12-06-r13`; the two `show_on_teaser` columns are added on boot and the comments table is created automatically |

Manual smoke test after deploy: tick a project for the teaser and confirm it flips on `/`; open
`/scorecard`, search `sch mak`, filter by sector/year, play a video project, open *View details*, post a
comment and hide it from **Admin → Scorecard**; ask the assistant for a page link and confirm it answers with
`https://yes-father.com/...`; open the chat and check the GMT+1 time under each bubble.

