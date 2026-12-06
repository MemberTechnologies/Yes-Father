# RESULT — 2026-12-06 — Mobile filter sheet, in-flow bio TOC, console notes

Revision: **`2026-12-06-r19`** · Test suite: **44/44 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## What was asked

1. The filters on **scorecard**, **media** and **leadership** take too much space on mobile — compact them
   into a single button that opens a filter popup modal. Desktop must stay unchanged.
2. Move the collapsed **`about-toc is-collapsed`** from where it sits today to the **top-left of the
   about-content section** (desktop and mobile).
3. Explain the console messages seen on the contact page.

## 1. Mobile filter sheet

- New reusable pattern (CSS + JS in `views/partials/public-footer.ejs`):
  `.filter-shell` wraps a **⚙ Filters** toggle and a `.filter-sheet` that holds every control, plus a
  backdrop and a sticky header/footer.
- **Desktop is byte-for-byte unchanged in layout:** `.filter-shell,.filter-sheet{display:contents}` above
  760 px, so the wrappers vanish from layout and the search box/selects/buttons stay exactly where they were;
  the toggle, sheet header/footer and backdrop are `display:none`.
- **≤ 760 px:** the sheet is a fixed bottom sheet (`z-index:1410`, backdrop 1400, `body.is-filter-open` locks
  scroll) with a sticky “Filter …” header, ✕, and a sticky footer (`Cancel`/`Show results` + `Apply filters`).
  It closes on ✕, backdrop, footer buttons, `Esc`, or a viewport resize back to desktop.
- The toggle shows a **red count badge** of active filters (empty “All …” selects and the sort dropdown are
  not counted). Scorecard filters apply live, so changing a select closes the sheet; media and leadership
  submit normally.
- Inline action rows are hidden on mobile only: media’s `Filter` button (`.filter-inline-submit`) and the
  leadership `Apply/Reset` row (`.filter-inline-actions`).
- Wired into `views/public/scorecard.ejs` (`scFilters`, live `data-filter-auto`), `media.ejs`
  (`mediaFilters` form) and `leadership.ejs` (`leadFilters` form).

## 2. Collapsed biography TOC (`views/public/about.ejs`)

- `is-collapsed` is no longer `position:fixed; left:1rem; bottom:1rem`; it is now
  `position:static; width:fit-content; margin:0 0 1rem` — i.e. the first item of the single-column collapsed
  grid, **at the top-left of the about-content section**, on desktop and on phones (the ≤ 900 px override was
  updated too). The expanded panel (sticky 260 px rail) is unchanged.
- `localStorage` memory, `Esc`/outside-click collapsing and the `aria-expanded` handling are untouched.

> Note: `.about-toc` exists only on `/about` (`views/public/about.ejs`); the home page has no table of
> contents, so this change is the one place the element is rendered.

## 3. Console messages on /contact — not from this site

- `OTS parsing error: … WOFF 2.0 …` (`normal?lang=auto`) and
  `The powerPreference option is currently ignored … requestAdapter()` / `No available adapters` are emitted by
  **Chrome itself** (built-in translation injecting Google Translate assets + the on-device AI/WebGPU probe
  that a page with text inputs triggers), not by the app.
- Verified: Turnstile’s `api.js` (the only third-party script on `/contact`) contains **zero** occurrences of
  `requestAdapter`, `powerPreference` or `lang=auto`, and no project file uses WebGPU/translate APIs.
- Nothing to fix; documented in README under “Browser console messages that do not come from this site”,
  including the optional `<meta name="google" content="notranslate">` opt-out (not applied, so supporters can
  still translate the site).

## Verification

- `npm test` → **44/44**, including two new tests:
  - “scorecard, media and leadership filters collapse into one button on mobile” — asserts the shell/sheet
    markup on all three pages (with a temporary scorecard project fixture), the desktop `display:contents`
    rule, the mobile sheet rule, the badge and the close affordances.
  - “the collapsed biography TOC sits at the top-left of the about content” — asserts `position:static` on
    desktop and mobile, that nothing pins it to the viewport, and that the TOC markup precedes
    `.about-content` (temporary `about_content` fixture, removed afterwards).
- Manual render probe: `/media` and `/leadership` emit `data-filter-shell` with the expected ids; `/about`
  keeps the new CSS; `/scorecard` renders the toolbar when projects exist.

## Deploy

`bash scripts/safe-pull.sh`, restart the app in cPanel, confirm `/healthz` → `2026-12-06-r19`.
