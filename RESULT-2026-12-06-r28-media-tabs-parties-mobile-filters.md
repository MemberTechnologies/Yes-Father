# RESULT — 2026-12-06 — Media/news tabs, party register, Situation Room sub-tabs, mobile filters, assistant link budget (r28)

Revision: **`2026-12-06-r28`** · Test suite: **63/63 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## 1. Fewer links in an assistant answer

- `buildSystemPrompt()` and the grounded prompt now state a hard **link budget**: at most **two** links in a whole
  answer, only when a link helps; never one per point, never a repeat, never a closing list of links.
- Enforced server-side too, because a model can ignore instructions: `AI_MAX_LINKS_PER_REPLY` (default 2, clamp
  0–6), `limitReplyLinks()` for the JSON reply and `createLinkBudgeter()` for the streamed one. The streamer
  releases whole sentences (a URL is never cut in half), keeps the **words** of an over-budget
  `[label](url)` link while dropping the address, removes surplus bare URLs, then tidies the damage (empty
  brackets, dangling "at …", double spaces).
- Verified live with the new `scripts/probe-ai-links.js` (asks for "the links" on purpose):

```
LINKS 2 [ 'http://localhost:3000/manifesto', 'http://localhost:3000/scorecard' ]
TOTAL 5425 ms
```

## 2. Media Centre: combined landing page + news/media tabs

- `/media` has three views: **Everything** (curated mix — lead story, two companion stories, then "Latest news" and
  "From the media centre" columns), **`?tab=news`** (published news only) and **`?tab=media`** (media files only).
  Pagination keeps the tab, the search and the filters.
- New shared cards `views/partials/media-card.ejs` and `views/partials/news-card.ejs` (grid / row / lead variants).
- New public article page `GET /news/:slug` (`views/public/news-article.ejs`) with `NewsArticle` JSON-LD, related
  stories and the normal 404 fall-through; home-page news cards and `/sitemap.xml` now link to it.

## 3. Political Parties register

- `political_parties` table + seed from the built-in list, cached for a minute; the **Political Parties** admin tab
  (`election.parties`) adds, edits and deletes parties (delete is refused while an election contests the party, and
  renaming an abbreviation rewrites the stored codes).
- Election Settings now builds its contested-party list from a **dropdown of the register** with removable chips
  (plus a `<noscript>` multi-select). Elections store only codes, so a rename/recolour is reflected everywhere
  immediately.

## 4. Situation Room, sub-tabs and mobile filters

- Election group order: **Situation Room** (first; nests *Election Dashboard* + *Incident Reports*), Election
  Settings, Political Parties, Results & Publishing, Compare Submissions, Upload Result, Agents & Assignments,
  Constituency Settings. "Situation room" is now **Incident Reports**. Both pages carry the same in-page tab bar.
- Sidebar highlights exactly one item per page, including `/admin/election/incidents/new`, where the deepest
  sub-tab is marked current.
- Every admin filter block collapses behind a single button at ≤760 px: Results & Publishing, Compare Submissions,
  Election Settings, Incident Reports (status/severity and the cascade share one sheet) and the Agents &
  Assignments form. Desktop stays inline.
- Constituency Settings level pills become a **dropdown** on phones.

## Verification

- `npm test` → **63/63**, with a new end-to-end test covering the party register (create → appears in the election
  dropdown → election keeps the code → delete refused while in use → rename → delete after the election is gone),
  the mobile filter shells on five admin pages, the constituency level dropdown, the three media views, the news
  article page (200 + 404), and source assertions for the assistant link budget.
- Sidebar test updated for the new structure (group highlight + sub-tab `aria-current`, one current item per page).
- `tests/config.test.js` asserts the `political_parties` table and the `election.parties` permission.
- `node --check app.js` clean; `scripts/probe-ai-links.js` kept as the quick way to re-check the link budget.
