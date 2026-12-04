# RESULT — 4 December 2026 (tenth issue)

## Prompt

> "I edited the site tagline in Website Config tab but it did not reflect in the public page. Please ensure that all edited contents are saved and displayed appropriately. When creating a scorecard, manifesto, news, and campaign events, they should all have media attachment feature and the media should be displayed on the public pages."

## 1. Why the tagline never changed

Saving already worked — `POST /admin/site-config` stored every submitted value. The problem was that
**no public template ever read them**: the home page hero had the tagline hard-coded:

```html
<span class="hero__title-sub">Consolidating the Mandate.<br>Building a Greater Benue.</span>
```

### Fix — settings are now part of every render

1. **`DEFAULT_SITE_SETTINGS`** — one constant holding every editable key + fallback (`site_title`,
   `site_tagline`, `contact_email`, `contact_phone`, `campaign_office_address`, the five social URLs
   and the security flags). The seeder iterates it (with `SITE_SETTING_GROUPS` for grouping), so a new
   setting only has to be declared once.
2. **`getSiteSettings()`** — loads the table, merges it over the defaults, caches for 30 s so public
   requests don't hit the DB each time; `invalidateSiteSettings()` clears the cache.
3. **Exposure** — `res.locals.site = await getSiteSettings()` in the request-locals middleware, and
   `site: DEFAULT_SITE_SETTINGS` is part of `DEFAULT_VIEW_LOCALS` (so `site` also exists on error pages).
4. **Save route** — `findOrCreate` (a deleted key is re-created), field-name validation, change count,
   `ActivityLog` entry, `[SETTINGS] Website settings saved` log, `invalidateSiteSettings()`, and a
   clearer flash: *“the public site now shows the new values”*.
5. **Templates**
   - `public/home.ejs` → hero headline renders `site.site_tagline` (fallback kept).
   - `partials/public-header.ejs` → `<meta name="description">` and the `<title>` fallback use
     `site_tagline` / `site_title`.
   - `public/contact.ejs` → “Ways to reach us” lists the edited **email, phone, office address** (each
     hidden when empty) + a **“Follow the campaign”** row with whichever social URLs are set
     (empty ones skipped, `tel:`/`mailto:` properly encoded).

## 2. Media attachments for news, manifesto, scorecard and events

### Data model

| Module | Column | Status |
|---|---|---|
| News | `news_posts.featured_image_path` | existed, now populated |
| Scorecard | `scorecard_publications.cover_image_path` | existed, now populated |
| Manifesto | `manifesto_sectors.image_path` | **new** |
| Events | `campaign_events.image_path` | **new** |

Both new columns were added to `runSafeMigrations()` — added automatically to existing databases on
restart, and created by `sync` on fresh ones.

### Upload pipeline

* New directory constant **`CONTENT_UPLOAD_DIR = public/uploads/content`** (created at boot;
  `.gitkeep` committed).
* `contentImageUpload` — a multer instance that accepts **images only**, honours `UPLOAD_MAX_SIZE_MB`
  and writes to `content/` (`req.uploadTarget = 'content'`).
* `contentImageMiddleware` parses the multipart body; **`csrfAfterUpload`** then validates the token
  (multipart bodies are only readable after multer ran — see RESULT-…-ai-config-csrf-403).
* `contentImagePath(req)` returns `/uploads/content/<file>`; `removeContentImage()` deletes the old
  file when an image is replaced or removed.

### Routes

| Route | Purpose |
|---|---|
| `POST /admin/news` | create with `imageFile` → `featuredImagePath` |
| `POST /admin/manifesto` | create with `imageFile` → `imagePath` |
| `POST /admin/manifesto/:id` | edit; replaces the image, honours `removeImage=true` |
| `POST /admin/scorecard/publication` | create with `imageFile` → `coverImagePath` |
| `POST /admin/events` | create with `imageFile` → `imagePath` |
| `POST /admin/news/:id/image` | attach/replace an image on an existing post |
| `POST /admin/events/:id/image` | attach/replace an image on an existing event |
| `POST /admin/scorecard/publication/:id/image` | attach/replace a cover on an existing publication |

All eight are registered in `MULTIPART_UPLOAD_ROUTES` (now 12 routes), so they use the CSRF-after-upload
flow while multipart requests to any other path still receive `415`.

### Admin UI

* `news-manager`, `events-manager`, `manifesto-manager` (create **and** edit) and `scorecard-manager`
  forms are now `enctype="multipart/form-data"` with a *Feature image* / *Cover image* input.
* The list views gained a compact inline uploader (*Image* / *Cover*) so items created before this
  change can still get an image; the manifesto edit form shows the current image plus a
  *Remove current image* checkbox.

### Public rendering

* **Home** — news and event cards render `<img>` when a path exists (`loading="lazy"`,
  190 px, `object-fit:cover`).
* **Manifesto** — a 260 px illustration above each sector header.
* **Scorecard** — a new “edition strip” of cover cards above the interactive book (only when at least
  one publication has a cover).
* Hover zoom and rounded framing live in the global stylesheet (`public-footer.ejs`), so no other
  template needed changing.

## 3. Verification

| Check | Result |
|---|---|
| `node --check app.js`, NUL scan | OK / 0 |
| Home hero shows the **edited** tagline (not the hard-coded one) | PASS |
| Header `meta description` uses the edited tagline | PASS |
| Contact page shows edited email / phone / address / social link | PASS |
| Empty contact/social fields are hidden | PASS |
| Fallback tagline when no settings are available | PASS |
| Home renders news **and** event images | PASS |
| Manifesto renders the sector image | PASS |
| Scorecard renders edition covers | PASS |
| Admin managers render multipart forms + image UI (incl. remove checkbox) | PASS |
| Allow-list accepts all 12 upload endpoints, rejects `/admin/users`, `/login`, `/admin/news/5`, `/admin/events/x/image` | PASS |
| App boots and logs `"revision":"2026-12-04-r9"` | PASS |

## 4. Deploy

```bash
git pull origin main
# Restart in cPanel → Setup Node.js App
```

No `npm install` needed (no new dependencies). On restart `runSafeMigrations()` adds the two new
columns, and `public/uploads/content/` is created automatically (it must be writable by the app user).

Then edit the tagline in **Website Config → Save all settings** and reload the home page — it updates
immediately. Attach an image while creating (or via the inline uploader on) a news post, manifesto
sector, scorecard publication or event to see it on the public pages.
