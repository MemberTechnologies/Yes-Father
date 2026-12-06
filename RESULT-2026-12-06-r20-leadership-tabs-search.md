# RESULT — 2026-12-06 — Leadership tabs, sticky bio TOC, justified copy, search suggestions

Revision: **`2026-12-06-r20`** · Test suite: **46/46 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## What was asked

1. Leadership page: the `lead-tabs` belong **inside** the filters modal on mobile.
2. Leadership page: “Campaign Leadership” heading was black — it must be white.
3. About page: the collapsed `about-toc` must **stay below the header** and remain visible while scrolling.
4. Justify the paragraphs in `.about-block__body`.
5. Justify `.proj-modal__desc` (scorecard project dialog).
6. Every search bar should open a dropdown of the closest matches while typing.

## What changed

### Leadership (`views/public/leadership.ejs`)
- The `<nav class="lead-tabs">` block moved **into** `.filter-sheet`. Because `.filter-shell`/`.filter-sheet`
  are `display:contents` above 760 px, desktop is byte-identical (tabs above the filter bar); below 760 px
  the tabs now live inside the ⚙ Filters sheet (`@media(max-width:760px){.filter-sheet .lead-tabs{margin:0}}`).
- Page hero is white on the flag gradient: `.page-hero{color:#fff;padding:5rem 0 4rem}`,
  `.page-hero h1{color:#fff;…}`, `.page-hero__lede{color:rgba(255,255,255,.9);…}` — the heading is no longer
  the global near-black `h1` colour.
- Safety net: the shared `.page-hero h1` rule in `public-footer.ejs` now also sets `color:#fff`.

### About (`views/public/about.ejs`)
- Collapsed TOC is **`position:sticky; top:92px; z-index:870`** (76 px below 900 px) at the top-left of the
  about-content column — it follows the reader down the biography and can never ride up over the sticky header
  (header is z-index 900). `.about-layout.is-toc-collapsed` is now `display:block` so the sticky containing
  block is the whole biography; the expanded sticky rail is unchanged.
- `.about-block__body p` is justified (`text-align:justify; text-justify:inter-word; text-align-last:left`).

### Scorecard (`views/public/scorecard.ejs`)
- `.proj-modal__desc` justified with a left-aligned last line.

### Search suggestions (new)
- `GET /api/search/suggest?q=…` in `app.js` → `{ query, results:[{type,title,meta,url}] }`, max 8, ranked by
  token matches (title-prefix beats body), `q` capped at 60 chars, `< 2` chars returns `[]`, protected by a new
  `suggestLimiter` (90/min per IP, `SUGGEST_RATE_LIMIT_MAX` overridable).
- Sources — published rows only: manifesto sectors → `/manifesto/<slug>`; leadership officials →
  `/leadership?scope=<level>&q=<name>`; scorecard projects → `/scorecard#project-<id>`;
  media items → `/media?q=<title>`; biography sections → `/about#section-<key>`.
- Client (`views/partials/public-footer.ejs`): every `input[type="search"]` is auto-enhanced — 280 ms debounce,
  `AbortController` for superseded requests, per-query cache, type pill + title + meta, “Closest matches”
  header, “No matches for …” state, `role=combobox/listbox`, `aria-activedescendant`, arrow-key navigation,
  `Enter` opens the highlighted match, `Esc`/outside-click/blur closes. Styles: `.suggest*`.

## Verification

- `npm test` → **46/46**, including:
  - suggestions API returns `/manifesto/education` for `q=education`, `[]` for one-letter and unmatched queries;
  - `/media`, `/leadership`, `/scorecard` all ship the dropdown wiring (`input[type="search"]` binding,
    `'/api/search/suggest?q='`, `.suggest__item`, `aria-autocomplete`);
  - leadership: `lead-tabs` inside `#leadFilters`, white `.page-hero h1`, filter-sheet behaviour unchanged;
  - about: collapsed layout `display:block`, sticky `top:92px` desktop / `top:76px` mobile, never `fixed`,
    justified biography paragraphs;
  - scorecard: justified `.proj-modal__desc`.
- Live probe: `q=edu` → `[Manifesto] Education → /manifesto/education`; `q=health` → Healthcare; leadership
  page renders the tabs inside the sheet and the white hero CSS.

## Notes

- Suggestions search **published** content only; the media/leadership links re-use the existing GET filters so
  the visitor lands on a page that already shows the match.
- The dropdown degrades gracefully without JavaScript: the forms still submit exactly as before.

## Deploy

`bash scripts/safe-pull.sh`, restart the app in cPanel, confirm `/healthz` → `2026-12-06-r20`.
