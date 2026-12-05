# RESULT — 5 December 2026 (twelfth issue)

## Prompt

> "Redesign the hero section like the reference banner; texts must be clearly readable (cards where necessary); design desktop and mobile separately; similar backgrounds for `auth-card_side`; same background for all page heroes; eyebrow text more vibrant/bold. On mobile everything in the hero (including the portrait) must fit the screen height without truncation. The hero portrait needs Caption and Description fields, must be a slideshow that autoplays every 3 s, and must support videos that autoplay without sound."

## 1. Hero redesign — banner artwork + glass text card

The hero now reproduces the language of the reference image **entirely in CSS** (no new image
requests):

| Layer | Element | Effect |
|---|---|---|
| Sweeping ribbons | `.hero-art__ribbon--top` / `--bottom` | rotated ellipses with a green → red `#ba0606` → blue `#03a9fc` gradient and a thin secondary band |
| Halftone dots | `.hero-art__dots` | masked radial-gradient dot field, top-left (like the banner) |
| Light beams | `.hero-art__beam` | conic gradient, rotated, top-right |
| Blue glow wave | `.hero-art__wave` | radial ellipse bottom-centre |
| Crowd band | `.hero-art__crowd` | repeating head/shoulder silhouettes along the bottom edge |

**Readability:** all copy lives inside `.hero__content` — a translucent (`.66 → .44` alpha) blurred
“glass” card with a red left border, so text is legible over the artwork on any screen.

**Typography kept from earlier briefs** (very bold `YES FATHER`, tagline, one-line buttons, one-line
meta) but retuned for the new layout.

## 2. Desktop vs mobile are designed separately

* **Desktop (> 820 px):** two columns — text card (1.05fr) + portrait/slideshow stage (0.95fr, 4:5);
  hero padding `.9rem 0 1.1rem`.
* **Mobile (≤ 820 px):** single column; the hero becomes `min-height: calc(100svh - 54px)` and is
  flex-centred, so the **brand, tagline, lede, buttons, meta row and the slideshow all fit inside the
  viewport height with nothing cut off**. Sizes are clamped (brand `1.6–2.3rem`, lede `.79rem`, buttons
  `.7rem`, meta `.54rem`) and the stage is capped at `34svh` (`28svh` on very short screens).
* No `line-clamp`/overflow hiding is used anywhere in the hero — content is simply sized to fit.

## 3. Page heroes and the auth-card side

* `.page-hero` uses the same gradient + two rotated ribbon pseudo-elements (`::before` with the
  green→red→blue sweep, `::after` with the reverse sweep), a text-shadowed title and a translucent
  lede card — so every inner page (About, Manifesto, Scorecard, Media, Live, Contact…) matches the home
  hero.
* `.auth-card__side` gets the same artwork: green→blue base, `::before` ribbon, `::after` crowd band,
  content centred above them.
* **Eyebrow**: now solid red `#ba0606`, white `800`-weight uppercase with `0.12em` tracking, rounded
  pill and a red glow — vibrant and unmistakable (applies to every `.eyebrow`, including page heroes).

## 4. Hero slideshow with captions, descriptions and video

* New model **`db.HeroSlide`** (`hero_slides`): `mediaType` (`image|video`), `mediaPath`, `caption`,
  `description`, `sortOrder`, `isActive`.
* Uploads go to **`public/uploads/hero/`** via a dedicated multer instance that accepts images **and**
  videos (`heroMedia` field), size-limited by `UPLOAD_MAX_SIZE_MB`, CSRF validated after parsing
  (`csrfAfterUpload`) and registered in `MULTIPART_UPLOAD_ROUTES`.
* **Admin → Website Config → Hero slideshow** card: add a slide (file + Caption + Description + sort
  order), edit caption/description/order/active on existing slides, delete a slide (file removed from
  disk too). The legacy single **Hero portrait** uploader is still there and acts as a fallback.
* **Public home hero** renders `<figure>` slides; **caption + description** are shown in a gradient
  caption bar at the bottom of each slide.
* **Slideshow behaviour:** `data-interval="3000"` → advances every **3 s**; dots let you jump to a
  slide; pauses on hover/focus; respects `prefers-reduced-motion`. Videos are `muted`, `loop`,
  `playsinline`, `autoplay` and are (re)started only while their slide is active.
* If there are no slides it falls back to `site.hero_portrait`, and if that is empty it shows the
  branded “YF” placeholder card.

## 5. Verification performed

| Check | Result |
|---|---|
| `node --check app.js`, NUL scan | OK / 0 |
| Hero renders the slideshow with **caption + description** | PASS |
| Video slide carries `muted`, `loop`, `playsinline`, `autoplay` | PASS |
| Autoplay interval **3000 ms** + dot navigation | PASS |
| Falls back to the uploaded portrait when there are no slides | PASS |
| Placeholder card when nothing is configured | PASS |
| Artwork layers (ribbons, dots, beam, crowd) + glass text card + blur | PASS |
| Mobile fit rules (`min-height:calc(100svh - 54px)`, stage capped at `34svh`/`28svh`) | PASS |
| Page heroes reuse the artwork (`::before` ribbon) | PASS |
| Auth-card side reuses the artwork (`::before` ribbon, `::after` crowd) | PASS |
| Website Config manages the slideshow (add / edit / delete, caption + description) | PASS |
| Allow-list accepts `/admin/site-config/hero` | PASS |
| App boots (`hero_slides` created by sync on first run) | PASS |

## 6. Deploy

```bash
cd ~/yes-father
git pull origin main
# Restart the app in cPanel → Setup Node.js App
```

1. `public/uploads/hero/` is created at boot (`.gitkeep` is committed) — it must be writable.
2. The `hero_slides` table is created automatically by the schema bootstrap on the first restart.
3. **Admin → Website Config → Hero slideshow**: add each portrait (Caption + Description) and/or a
   short **MP4/WebM** video. Order them with *Sort order* (lower first); untick *Active* to hide one.
4. Hard-refresh the browser — the new hero, page-hero artwork and auth background appear immediately.

Notes:

* Browsers only autoplay **muted** video — the player is muted/looped by design, so the requirement is
  met; there is no sound by design.
* Keep hero videos short and under `UPLOAD_MAX_SIZE_MB` (default 25 MB) for fast mobile loading.
* The legacy single **Hero portrait** card still works as the fallback when no slides exist.

## 7. Follow-up refinements (same release)

| Request | Implementation |
|---|---|
| Slide caption centred | `.hero-slide__caption{align-items:center;text-align:center}` |
| White added + **exact** flag colours `#218A0A`, `#FFFFFF`, `#2F94F7`, `#ED1111`, pure (no diffusion), fair share | the ribbons are now **solid hard-stop bands** — top: green `0–22%`, red `22–44%`, white `44–58%`, blue `58–100%`; bottom (upwards): blue `0–30%`, white `30–48%`, red `48–74%`, green `74–100%`. Base hero = pure `#218A0A`; dots/beams = pure white; crowd silhouettes = pure `#2F94F7`. The old multi-colour **radial gradients were deleted**, so no colour blends into another |
| Hero contents centred horizontally | `.hero__inner{justify-items:center;text-align:center}`, `.hero__content{margin-inline:auto;text-align:center}`, actions and meta `justify-content:center`, media stage centred |
| Remove the hero portrait | the hero is now driven **only** by the slideshow; the `hero_portrait` fallback was removed from the template and the *Hero portrait* upload card was removed from Website Config (the setting and route remain unused for backward compatibility) |
| Mobile: remove spaces, shrink `hero_content` | hero `min-height:calc(100svh - 52px)` with `.3rem` padding, brand `clamp(1.25rem,6.4vw,1.75rem)`, tagline `.72rem`, lede `.7rem`, buttons `.64rem`, meta `.68rem/.46rem`, slide stage `29svh` (`23svh` on short screens) — content + slide fit the viewport with nothing cut |
| `cta-card__actions` centred | `display:flex;flex-wrap:wrap;justify-content:center` |

Verified: slide caption centred, all four colours present as solid bands (no `radial-gradient(120% 90% …)`
left), no portrait fallback (empty state instead), mobile fit rules present, CTA actions centred,
Website Config keeps the slideshow and no longer shows the portrait card, page-hero/auth artwork intact.

## 8. Page-hero lede, favicon delivery and mobile hero spacing

| Request | Implementation |
|---|---|
| `.page-hero__lede` centred on **all** pages | Root cause: each page template declares its own `.page-hero__lede{…;margin:0}` in a `<style>` block that is emitted **after** the shared footer stylesheet, so it won. The rule in **about, account, contact, live, manifesto, media and scorecard** was changed to `margin:0 auto;text-align:center;`, and a global `.page-hero__lede{text-align:center;margin-inline:auto}` remains as a fallback |
| **Favicon** must be `public/favicon.png` and must display | `public/favicon.png` is committed (192×192). All three `<head>`s (public header, admin header, standalone admin login) now declare **only** the PNG (`icon`, `shortcut icon`, `apple-touch-icon`) — the competing `alternate icon` SVG link was removed. Browsers request `/favicon.ico` **directly**, which used to 404: a new route serves the PNG for both `/favicon.ico` and `/favicon.png` with `Content-Type: image/png` and a 7-day cache. If the PNG is ever missing from a deployment, it is regenerated from `favicon.svg` at boot |
| Mobile hero: **remove every gap** between lede, title-sub, actions, meta and media | `@media(max-width:820px)`: `.hero__inner{gap:0}`, `.hero__title{margin:0}`, `.hero__title-sub{margin:0}`, `.hero__lede{margin:0;padding:0}`, `.hero__actions{margin:0;padding:0}`, `.hero__meta{margin:0;padding:0}` (only a 1 px divider border), `.hero__media{margin:0;padding:0}` |
| **Increase** the media height | stage is now `aspect-ratio:16/10; max-height:40svh` (was `16/9` / `29svh`), and `34svh` on screens shorter than 640 px |
| Media must always **fit** the container so everything is visible | `.hero-slide__media{object-fit:contain;object-position:center;background:#04231a}` on mobile — images *and* videos are shown in full (no cropping), with the dark stage background behind any letterbox |

Verified: the centred rule is present in all seven page templates, the favicon link exists in the public
header, admin header **and** admin login (and no `alternate icon` remains), the `/favicon.ico` route is
registered and the file on disk is a valid PNG, the mobile zero-gap + `40svh` + `object-fit:contain`
rules render, and the slideshow/caption centring still passes.
