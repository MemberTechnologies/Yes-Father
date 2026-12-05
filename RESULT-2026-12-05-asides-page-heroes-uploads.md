# Asides, flag page heroes, mobile contact order and upload progress

Date: 2026-12-05

## 1. Asides: dark, always left, collapsible, max 70 % of the screen

The app has exactly two `<aside>` elements (`admin-sidebar.ejs`, used on every admin page, and the About
page table of contents). Both were reworked.

**Administration aside**

| Before | After |
|---|---|
| mobile: off-canvas drawer, hidden until toggled, full 260 px | always on screen at the left, collapsed to a **58 px icon rail** by default |
| desktop collapse persisted, mobile never collapsed | **one toggle** (topbar button, `Esc` on phones) for both, persisted in `localStorage` |
| 260 px wide when open on a phone (67 % of 390 px, more on smaller screens) | `min(70vw, 260px)` — never more than **70 % of the viewport** |
| light green gradient | dark `#04231a → #062b1d → #04201a` panel with a subtle right border |

The off-canvas `translateX(-100%)` rules and the `.sidebar-overlay` element/JS were deleted. The mobile
"force labels visible" override was also removed, otherwise the rail could not collapse on a phone. A
one-line inline script right after `<div class="admin-shell">` applies the stored/mobile state **before the
aside is parsed**, so the panel never flashes open on a phone.

**About page aside** (`.about-toc`): dark panel on the left of the article grid with a *Sections ▾* toggle
(chevron rotates, list hides, `localStorage` key `yf.aboutToc.collapsed`); `max-width:70vw` below 900 px so
it never spans the screen.

## 2. Every page hero uses the home hero's flag artwork, sharply separated

- The seven page-specific `.page-hero{background:linear-gradient(135deg,green…)}` declarations were removed
  and the three photo-based page-hero rules in `public-footer.ejs`
  (`desktop-hero-background.jpg`, `mobile-hero-background.jpg`) were dropped, so page heroes no longer
  depend on an uploaded image.
- `.page-hero` now uses the same composition as the home hero: `#218A0A` base + halftone dots, and two
  curved ribbons (`::before` top, `::after` bottom, both `border-radius:50%`, rotated −5°/4°, height
  54 %/52 %) carrying **green → red → white → blue**:

  ```
  linear-gradient(180deg,#218A0A 0 22%,#ED1111 22% 44%,#FFFFFF 44% 58%,#2F94F7 58% 100%)
  linear-gradient(0deg,#2F94F7 0 30%,#FFFFFF 30% 48%,#ED1111 48% 74%,#218A0A 74% 100%)
  ```

  Every stop is duplicated (`22% 44%`), so each colour meets the next on a **hard edge** — no diffusion.
- The copy sits in a blurred translucent panel (`.page-hero > .container`, red left border) so white text
  stays readable even where the white band passes behind it; the double box around the lede was removed.

## 3. Contact page on mobile: form above the contact details

```css
@media(max-width:900px){
  .contact-layout{grid-template-columns:1fr;gap:2rem;}
  .contact-form-wrap{order:-1;}
}
```

## 4. Upload progress everywhere + 100 MB limit

- `UPLOAD_MAX_SIZE_MB` default is now **100** (`app.js`), mirrored into every admin page as
  `<meta name="upload-max-bytes">`; `.env.example`, the media/profile/scorecard hints were updated.
- A new module in `admin-footer.ejs` intercepts **every** `enctype="multipart/form-data"` form (media
  library, hero slides, news/event/manifesto/scorecard images, avatar, scorecard pages) and submits it with
  `XMLHttpRequest`:
  - `xhr.upload` `progress` → bar width and `%` label (`0→100 %`, clamped),
  - `xhr.upload` `load` → “Upload complete — saving…”,
  - response 2xx/3xx → “Upload complete ✓”, then the returned page is opened (flash message intact),
  - HTTP/network error → red bar with the status and the submit button re-enabled,
  - files over the limit are refused **before** sending, naming the file, its size and the limit,
  - the clicked submit button (`event.submitter`) is preserved, and the listener runs in the **bubble**
    phase so the rich-text editor syncs its HTML into the form first.

## 5. Verification

- `node --check app.js` — clean.
- All 14 touched EJS templates compile (`ejs.compile`).
- Inline `<script>` blocks parse (`vm.Script`).
- The upload module was driven against a stub DOM: oversized file → no request + “File too large”;
  progress 50 % → bar 50 %, 150 % → clamped to 100 %; body sent → “Upload complete — saving…”;
  response 302 → “Upload complete ✓” and the redirect is followed. **All 17 assertions passed.**
- Assertions also confirm the sharp band stops, the `min(70vw,260px)` cap, the rail default, the dark About
  aside, `order:-1` on mobile and the 100 MB limit in `app.js` + `.env.example`.

## 6. Notes

- Cloudflare's free plan caps request bodies at 100 MB — a video right at the limit can be refused by the
  edge with a 413 before Node sees it (see README).
- Nothing changes in the database; no migration is required.
