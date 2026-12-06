# RESULT — 2026-12-06 — Leadership directory, hero copy, header CTA

Revision: **`2026-12-06-r18`** · Test suite: **42/42 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## What was asked

1. Hero copy (“Yes Father”, tagline, official-campaign lede) much bolder and bigger, with
   “Hyacinth Iormem Alia” in its own, more prominent container.
2. Hero media must fill the whole container (an empty strip was appearing on the right on some devices).
3. Remove the header **Sign In** button; **Join the Movement** should pop down Sign in / Register.
4. A new **Leadership** page in the header navigation with state / zonal / LGA / ward / polling-unit filters,
   search, official cards (photo, designation, name, phone, e-mail), hierarchy ordering, State shown by
   default, and admin-only create/edit/delete.

## What changed

### Hero (`views/public/home.ejs`, `views/partials/public-footer.ejs`)
- `.hero__brand` → `clamp(2.2rem,6.2vw,3.6rem)`/900, `.hero__title-sub` → `clamp(1rem,2vw,1.22rem)`/800,
  `.hero__lede` → `1.2rem`/600 (mobile `.8rem`/600).
- New `.hero__lede-name`: the candidate’s name in a red flag pill (`#ba0606 → #ED1111`), 900 weight,
  `1.14em`, white type, red glow — the heaviest element in the hero.
- **Media fill fix:** removed the inline `max-width = min(layout cap, natural image width)` and the
  `layoutCap` measurement that narrowed the slider to the photo’s own pixel width — that is what left the
  empty strip on the right. The stage is now `width:100%` with a `#04231a` backing and the media is
  `object-fit:cover`, so the picture always covers the frame. Ratio tracking (`2/3 … 3/4`) is unchanged.

### Header (`views/partials/public-nav.ejs`)
- Guest CTA is a single **Join the Movement** `<details>` dropdown with **Sign in** and **Register**
  (outside-click / `Escape` / link click close it; static full-width panel inside the mobile menu).
- **Leadership** added between *Live* and *Contact*.

### Leadership directory
- Model `LeadershipOfficial` → `leadership_officials` (`scope` enum, zone/LGA/ward/PU, contacts, photo,
  `sortOrder` = hierarchy position, `isPublished`). Created by the normal boot sync.
- Public `/leadership` (`views/public/leadership.ejs`): level tabs with counts, **State by default**,
  free-text search (all tokens must match) + zone/LGA/ward/polling-unit selects built from stored values,
  selects auto-apply, result counter, empty state, premium cards (portrait or initials, rank badge,
  designation pill, name, area line, `tel:`/`mailto:` links) and a “serve as an official” CTA.
- Admin `/admin/leadership` (`views/admin/leadership-manager.ejs`): create form, grouped list (State →
  Zonal → LGA → Ward → Polling Unit), edit, hide/show, delete, photo replace/remove; sidebar entry, dashboard
  quick action and `activeModule` wiring.
- Permissions `leadership.view/create/edit/delete/publish` seeded; Super Admin gets all five, Content Editor
  gets the module. Every admin route is `requireAdmin` + `requirePermission(...)`.

## Verification
- `npm test` → **42/42**: page renders, hero copy/scale/name container, frame fill (and the absence of the
  width cap), dropdown behaviour, leadership default/filters/search/hierarchy/publish, admin CRUD, permission
  seeding, schema (incl. `leadership_officials`), deployment helpers.
- Manual boot log: `[SEED] Permissions ready.` + table created; `/leadership` renders the empty state cleanly.

## Deploy
1. `bash scripts/safe-pull.sh` on the server (old script is still installed) → then
   `bash scripts/safe-pull.sh --configure` and `bash scripts/install-autopull.sh`.
2. Restart the app in cPanel → Setup Node.js App; `/healthz` must report `2026-12-06-r18`.
3. Admin → Leadership: add officials (State first), upload portraits, set hierarchy positions.
4. `.env` on the server still needs `SMTP_USER` / `SMTP_PASSWORD` for `yes-father.com:465` and the
   “Yes, Father” `APP_NAME` / `MAIL_FROM_NAME` values.
