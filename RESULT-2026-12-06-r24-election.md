# RESULT — 2026-12-06 — Election results, constituency settings, agents & situation room

Revision: **`2026-12-06-r24`** · Test suite: **57/57 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## What was asked

1. An **Electoral Results** page as a sub-tab of the Live page, with **Live Stream / Live Results / Past
   Results** aligned on one horizontal line.
2. Robust search + filters by **State, Senatorial Zone, National Assembly Constituency, LGA, State
   Constituency, Ward, Polling Unit**.
3. Live results with stats (**pie chart of the leading party**, turnout, etc.).
4. An admin **Constituency Settings** tab to create every level, and **every form that needs these parameters
   becomes a dependent dropdown** (zone → only its LGAs; ward → only its polling units…).
5. **Agent assignment** at any level; agents upload results (figures + result sheet + comment) **only for their
   jurisdiction**, and file **incident reports that alert the situation room immediately**.
6. A **separate admin tab group** for election management, results auto-updating in the dashboard, and
   **only published results visible publicly** (publish by any level).
7. Extra features to make it comprehensive and attractive.

## What was built

### Data model (4 new tables, created by `sequelize.sync()`)

| Table | Purpose |
|---|---|
| `constituencies` | one generic tree: `level` (`state`, `zone`, `federal`, `lga`, `state_constituency`, `ward`, `polling_unit`), `parentId`, `name`, `code`, `sortOrder`, `isActive` |
| `constituency_agents` | `constituencyId` ↔ `administratorId` (unique pair) |
| `election_results` | one row per polling unit: denormalised ancestor ids, ballot accounting, `partyVotes` JSON, result sheet, comment, `status`, `isPublished`, `isFinal`, audit ids/timestamps |
| `election_incidents` | place (any level + denormalised ids), category, severity, title, description, photo, `status`, reporter/resolver |

`seedElectionBaseline()` seeds the root **Benue State** once so the tree can be built immediately.

### Public side

- `/live` now renders a three-tab bar (**Live Stream · Live Results · Past Results**) on a single line
  (`flex-wrap:nowrap`, horizontally scrollable on phones) with per-tab SEO title/description.
- **Live Results**: seven-level cascade filters + free-text search, stat cards (**leading-party pie** drawn with
  `conic-gradient`, turnout, polling units reported vs in scope, valid-vote rate), ballot accounting, party
  bars and a polling-unit table (leading party, votes, valid, rejected, result-sheet link).
- **Past Results**: the same UI restricted to `isFinal` results published by the admin.
- **Auto-refresh**: the page polls `GET /api/live/results` every 25 s and reloads when `updatedAt` changes.
- Only `isPublished` + `status = published` rows are ever queried publicly.

### Admin side (new **Election** sidebar group)

- **Dashboard** `/admin/election` — polling units, published / awaiting verification / rejected, turnout,
  leading party, per-zone progress, latest uploads, open incidents; `/admin/api/election/summary` feeds a 15 s
  poller so the numbers **update automatically as agents upload**.
- **Results & Publishing** `/admin/election/results` — cascade + status filters, per-row Verify / Publish /
  Unpublish / To past / To live / Reject, **bulk publish by any constituency level**, CSV export.
- **Upload Result** `/admin/election/upload` — jurisdiction-limited cascade (agents only see their area),
  ballot accounting, per-party votes, result sheet (image/PDF ≤ 12 MB) and comment; re-upload replaces the
  figures and resets to `submitted`.
- **Agents & Assignments** `/admin/election/agents` — assign any administrator to any level (covers all
  descendants), list/remove assignments.
- **Situation Room** `/admin/election/incidents` (+ `/new`) — file incidents (category, severity, title,
  description, photo), acknowledge/resolve/reopen, severity colouring; filing sends the branded
  `election_incident_alert` e-mail to every administrator with `election.view` and logs an activity entry.
- **Constituency Settings** `/admin/election/constituencies` — create/edit/delete each level with parent
  validation, level chips with counts, “view children” drill-down and safe-delete rules (no orphaned children
  or election records).

### Dependencies & permissions

- `GET /api/election/children?parentId=…` (validates the parent level) powers every cascade;
  `?scope=jurisdiction` restricts it to the signed-in agent’s assignment.
- New permission module `election` (`view`, `constituencies`, `agents`, `upload`, `verify`, `publish`,
  `incidents`) and an **Election Officer** role. Agents need only `election.view` + `election.upload`.
- New upload directory `public/uploads/results` for result sheets and incident photos (image or PDF, 12 MB).

## Verification

- `npm test` → **57/57**, including three new end-to-end tests:
  - **Full flow**: create the seven-level chain through the UI, verify the dependent-dropdown API only returns
    the selected parent’s children (and never mixes federal constituencies into LGAs), upload a result,
    confirm it is *not* public before publishing, publish it, see it on `/live?tab=results` with the APC pie,
    verify `/api/live/results` reports the leading party and totals, move it to Past Results (disappears from
    Live, appears in Past), file an incident, acknowledge it, and read the dashboard summary JSON.
  - **Agent jurisdiction**: a non-super administrator with only `election.view` + `election.upload`, assigned
    to one ward, can upload for a polling unit inside that ward (stored, unpublished) and is refused for one in
    a sibling ward (nothing stored).
  - **Config**: the election tables exist, all seven `election.*` permissions are seeded, the Election Officer
    role holds them and the root state is present.
- Live probe: all six admin election pages, the three public tabs and both APIs answer 200 with real content.

## Deploy

`bash scripts/safe-pull.sh`, restart the app in cPanel, confirm `/healthz` → `2026-12-06-r24`
(boot log: `[SEED] Election constituency tree ready`), then in **Admin → Election → Constituency Settings**
build the tree and assign agents. Nothing needs a manual migration — the four tables are created on boot.
