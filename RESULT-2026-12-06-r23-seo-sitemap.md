# RESULT — 2026-12-06 — SEO optimisation, XML sitemap and profile-picture compressor

Revision: **`2026-12-06-r23`** · Test suite: **54/54 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## What was asked

1. Compress uploaded profile pictures before saving.
2. Fully optimise the site for search engines, with **at least 50** extensive keywords (including
   “best governor in Nigeria”, “best governor in the history of Benue State”).
3. Generate a sitemap file for Google Search.

## 1. Profile-picture compressor

Already shipped in `r22` and re-verified here: `avatarUpload` keeps the picture **in memory** (never on disk),
and `saveCompressedAvatar()` auto-rotates by EXIF, centre-crops with `sharp.strategy.attention` to
`AVATAR_MAX_DIMENSION`² (default **512**), encodes **WebP q82** and writes only that file to
`public/uploads/avatars/`. This release adds the missing **graceful rejection**: the parser is now wrapped, so
an oversized or unreadable picture flashes “That picture is too large — please choose an image under 10 MB.”
and returns to the profile page instead of showing a 500 error. Knobs: `AVATAR_MAX_DIMENSION`,
`AVATAR_WEBP_QUALITY`, `AVATAR_MAX_UPLOAD_MB`.

## 2. Full SEO layer

- **Keywords:** `SEO_KEYWORDS` — **73** curated phrases: the two requested headline phrases, candidate
  name variants, party/office terms, 2027 election and re-election terms, six policy sectors, and Benue
  geography (Makurdi, Gboko, Otukpo, Katsina-Ala, Vandeikya, Guma, Zone A/B/C, Tiv, Idoma). Emitted as
  `<meta name="keywords">` on every public page and extended per page.
- **Per-request SEO locals:** `buildSeoLocals()` produces canonical URL, robots policy, image, locale and the
  site-wide JSON-LD; `applySeo()` lets each route set a unique title/description/keywords/image/type and append
  page structured data.
- **Head tags on every page:** unique `<title>` + description, keywords, robots, `<link rel="canonical">`,
  author/publisher/language, `geo.region=NG-BE`, `geo.placename`, `geo.position`, `ICBM`,
  Open Graph (`type, site_name, locale, title, description, url, image, image:alt`), Twitter
  (`card=summary_large_image`, title, description, image, image:alt) and `<link rel="sitemap">`.
- **Structured data:** `WebSite` + `Organization` (address, e-mail, area served, optional socials) + candidate
  `Person` on every page; `WebPage` (home), `AboutPage` (/about), `CollectionPage`+`ItemList`
  (/manifesto, /leadership, /scorecard, /live), `ContactPage`+`ContactPoint` (/contact) and
  `Article`+`BreadcrumbList` on each `/manifesto/<slug>`.
- **Indexing:** public pages `index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1`;
  admin/account/auth routes and **all error pages** are `noindex, nofollow`.
- **`/robots.txt`:** allows crawling, disallows `/admin*`, `/account`, `/login`, `/register`, `/verify-email`,
  `/forgot-password`, `/reset-password`, `/api/`, `/healthz`, and advertises the sitemap.
- **`/sitemap.xml`:** generated from live data — eight public pages + every published manifesto sector, with
  `<lastmod>`, `<changefreq>`, `<priority>` and `<image:image>`; cached one hour.

## 3. Sitemap

`GET /sitemap.xml` (see above) is the file Google needs; submit
`https://yes-father.com/sitemap.xml` in Google Search Console. `robots.txt` already points at it.

## Verification

- `npm test` → **54/54**, with five new SEO tests:
  - every public page has a canonical absolute URL for its own path, `index, follow`, OG/Twitter tags, geo
    meta and a JSON-LD block;
  - the keyword list has **≥ 50 unique** entries and contains both requested phrases on all nine pages;
  - `/login`, `/register`, `/forgot-password` and the 404 page are `noindex`;
  - the sitemap declares the correct namespace, lists the home page + seven sections + **every** published
    sector, carries `<lastmod>`/`<priority>`, and never leaks an admin URL;
  - `/robots.txt` allows `/`, blocks `/admin`, `/account`, `/api/` and advertises the sitemap;
  - the sector page carries `Article`, `BreadcrumbList`, `Organization` and `Person` (naming
    “Hyacinth Iormem Alia”) with its own canonical.
- Live probe: home page ships **73 keywords**, 2 JSON-LD blocks, a 14-URL sitemap and the expected robots.txt.

## Deploy

`bash scripts/safe-pull.sh`, restart the app in cPanel, confirm `/healthz` → `2026-12-06-r23`, then open
`/robots.txt` and `/sitemap.xml` on the domain and submit the sitemap in Google Search Console.
