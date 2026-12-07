# RESULT — 2026-12-06 — Admin sidebar: only the active tab is highlighted

Revision: **`2026-12-06-r25`** · Test suite: **58/58 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## Problem

Every link in the new **Election** sidebar group was highlighted at the same time. The sidebar decided the
active link with `activeModule === link.module`, and all six Election links share the permission module
`election`.

## Fix (`views/partials/admin-sidebar.ejs`)

- The active link is now resolved from the **current path** (`currentPath`), not the module:
  - exact path match wins (highest score),
  - otherwise the **deepest** matching sub-path wins,
  - the module name is only used as a fallback for modules that own exactly one link.
  So `/admin/election` lights only *Election Dashboard*, `/admin/election/results` only *Results & Publishing*,
  `/admin/election/incidents/new` only *Situation Room*, and pages outside the group keep their single active
  item (the Dashboard link only matches `/admin` exactly, never `/admin/...`).
- The active link also gets **`aria-current="page"`** for screen readers (rendered with `<%-` so the quotes in
  the attribute are not HTML-escaped — caught by the new test).

## Verification

- `npm test` → **58/58**, with a new test that signs in and walks `/admin`, the six Election pages, the
  incident filing page and `/admin/manifesto`, asserting **exactly one** `admin-sidebar__link is-active`
  element per page, that its `href` is the expected link, and that `aria-current="page"` is present.
- Live probe of the running app: `/admin → /admin`, `/admin/election → /admin/election`,
  `/admin/election/results → /admin/election/results`, … one active link each, `aria-current` present.

## Deploy

`bash scripts/safe-pull.sh`, restart the app in cPanel, confirm `/healthz` → `2026-12-06-r25`.
