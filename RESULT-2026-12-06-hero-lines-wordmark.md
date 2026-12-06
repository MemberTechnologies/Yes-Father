# Hero copy lines, taller media frame and the “Yes, Father” wordmark

Date: 2026-12-06 · Revision `2026-12-06-r17`

## 1. Home hero copy

The lede is now six explicit lines instead of one flowing paragraph:

```
Official campaign home
for the re-election of
His Excellency,          ← accent block (.hero__lede-accent)
Reverend Father Dr       ← accent block
Hyacinth Iormem Alia,
Executive Governor of Benue State.
```

`<span class="hero__lede-accent">` wraps the two title lines and gives them a unique treatment: 900 weight,
uppercase, `letter-spacing:.045em`, **flag blue `#57C8FD`** with a soft glow — clearly distinct from the
white body lines. On mobile the lede drops to `.68rem / 1.22` line-height so six lines still fit the
viewport.

## 2. Hero media frame

| | Before | After |
|---|---|---|
| desktop stage | `aspect-ratio:4/5`, max width 420 px | **`--hero-ratio:3/4`**, max width **440 px** |
| mobile stage | `16/9`, `max-height:29svh` | **`4/3`**, `max-height:34svh` (27svh on short screens) |
| tall images | cropped by the fixed 4/5 frame | frame **grows slightly**, clamped between `2/3` and `3/4` |
| width vs image | always the layout width | `max-width = min(layout cap, natural image width)` — **never wider than the picture** |

Implementation: `home.ejs` measures the active slide (`naturalWidth/Height` for `<img>`,
`videoWidth/Height` for `<video>`), sets `--hero-ratio` on `.hero-slider__stage` and the inline `max-width` on
the slider. The layout cap is measured once without the inline style and re-measured (debounced) on resize;
values are recomputed on slide change, `load` and `loadedmetadata`. `object-fit:cover` is unchanged, so the
media still fills the frame exactly as before.

## 3. Mobile hero buttons

`.hero__actions .btn` on ≤ 820 px: `font-size:.74rem` (was `.64rem`), `padding:.44rem .3rem`,
`font-weight:800`, slight letter-spacing — noticeably larger and bolder without breaking the two-button row.

## 4. Wordmark: “Yes Father” → “Yes, Father”

44 replacements across `.env`, `.env.example`, `package.json`, `app.js`, `README.md`, `.gitignore`,
`public/favicon.svg`, and 13 views (nav, header, footer, home, login, register, verify-email, admin
header/footer/sidebar/login, 404, 500). `git grep "Yes Father"` (excluding historical RESULT notes) now
returns **nothing**.

Stored rows are migrated by a new `rebrandLegacyWordmark()` (called from `runSeeders()`): it replaces only
the brand token inside `email_templates.subject/name/html_body` and `site_settings.value`, so admin copy is
preserved and the change reaches databases seeded before the rename. Log: `[SEED] Rebranded n stored row(s)`.

> Gotcha found while testing: the first version of that query was written with a literal `'Yes Father'`,
> which the bulk rename script then rewrote to `'Yes, Father'` — turning the UPDATE into a no-op. The tokens
> are now built from parts (`['Yes','Father'].join(' ')`) and passed as bound parameters, so a future
> find-and-replace cannot break it. Verified by reverting one template + `site_title`, booting, and watching
> them flip with `[SEED] Rebranded 2 stored row(s) to "Yes, Father".`

## 5. Header subtitle

`.site-nav__title-sub` (`Gov. H.I. Alia 2027–2031`): **`color:#ED1111`** (flag red, brighter than the old
`--red-500`) and **`font-weight:900`** (was 800) with `letter-spacing:.01em`.

## 6. Verification

`npm test` → **34/34 pass** (~18 s) against Laragon MySQL 8.4.3 + Mailpit 1.22.3. New checks:

| Check | What it proves |
|---|---|
| `home hero lede is broken into the requested lines with a distinct accent block` | all six lines present, exactly five `<br>`, the accent span wraps “His Excellency, / Reverend Father Dr”, and its rule is 900-weight blue |
| `the wordmark reads "Yes, Father" everywhere and the header subtitle is red and heavy` | no “Yes Father” on `/`, `/about`, `/manifesto`, `/login`, `/register`; subtitle is `#ED1111` + 900 |
| `the hero media frame is taller, ratio-aware and never wider than the image` | `--hero-ratio:3/4`, `aspect-ratio:var(--hero-ratio,3/4)`, 440 px cap, mobile `4/3` + 34svh, `MIN_RATIO = 2/3`, `--hero-ratio` set at runtime, width capped at the image width |
| `mobile hero action buttons are larger and bolder` | `.74rem` / `.44rem .3rem` / `font-weight:800` in the ≤ 820 px block |

Live check on a booted instance: `/` contains the new lede lines, the wordmark, the red subtitle and the
440 px cap; `node --check app.js` passes.

## 7. Deploy

`bash scripts/safe-pull.sh` → restart → `/healthz` shows `2026-12-06-r17`. `.env` is local-only; the server
keeps its own `APP_NAME`, and the boot-time rebrand updates any stored template/setting text that still says
“Yes Father”.
