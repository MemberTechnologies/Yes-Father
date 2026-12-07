# RESULT — 2026-12-06 — Election settings, per-election uploads, comparison, roles & users

Revision: **`2026-12-06-r26`** · Test suite: **61/61 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## What was asked

1. On the live page, all filters in a single button that opens the filters modal.
2. Delete/edit for the state and every other constituency.
3. "Add Role" in Roles & Permissions for a permitted admin.
4. Users tab: Edit/Delete for every user; assign roles in the edit modal; the Electoral Agent role requires an
   area; users only reach the admin features their role(s) permit.
5. An Election Settings tab: configure the elections of the day, their contested parties and the registered
   voters per polling unit; several elections run at once; agents upload each election separately and never
   choose their place.
6. Results & Publishing: compare submissions from different agent levels to spot discrepancies.

## Implemented

**Live page filters** — `views/partials/election-filters.ejs` gained a `filterCollapsible` mode that wraps the
whole cascade in `.filter-shell.filter-shell--always`: one **Filters** button opens the modal at every screen
width (bottom sheet on phones). The public results panel and the new election selector use it.

**Constituencies** — every row (states included) now shows explicit **Edit** (opens the inline form) and
**Delete** (submits the guarded form) buttons in its summary; polling-unit rows also carry a **registered
voters** field, saved on create and update.

**Roles** — `POST /admin/roles` ("Add Role": name → slug, description, optional starting permissions),
`POST /admin/roles/:id` (rename), `POST /admin/roles/:id/delete` (blocked for system roles and for roles still
held by an administrator). Each card lists how many administrators hold it.

**Users** — `POST /admin/users/:id` edits the profile and assigns roles; `POST /admin/users/:id/delete` removes
the supporter and any admin access. The table keeps Edit / Disable / Delete, the edit modal is a single shared
dialog fed by a JSON payload per row (one cascade instance, no duplicate ids), and choosing **Electoral Agent**
reveals the seven-level area cascade. `syncUserAdministrator()` creates or updates the linked `administrators`
row (same e-mail and password hash, so the supporter signs in with the password they already have), sets its
roles and writes the `constituency_agents` assignment; without an area the save is refused. Removing every role
clears and deactivates that administrator. The sidebar is now **permission-driven** (`adminModuleAccess` from
`getAdminPermissions`), so a user only sees the modules their role(s) grant (`<module>.view`).

**Election Settings** — new `elections` table (name, date, description, sort order, active flag, contested
parties as JSON) seeded with a *General Election*; `election.settings` permission and a new **Electoral Agent**
role (view + upload only, never publish). `/admin/election/settings` lists the elections with inline editing,
activate/deactivate, delete and a party checklist, plus a bulk **registered voters per polling unit** editor.
`election_results` gained `election_id` and is unique per (election, polling unit): the model no longer owns
that index (sync would build it before the column exists), and `ensureElectionResultIndexes()` drops the legacy
`polling_unit_id` unique index after the safe migrations and creates the composite one, backfilling old rows
onto the default election.

**Agent uploads** — the upload form starts with the election, then renders exactly that election's parties;
`pollingUnitsWithin()` lists only the units under the agent's area (a single unit is preselected), the server
still re-checks the jurisdiction, and every upload also writes an immutable `election_result_submissions` row.

**Comparison** — `/admin/election/results/compare` groups submissions per polling unit, keeps the latest one per
level/agent, diffs the ballot accounting and each party, and flags units reported differently with the spread
per figure.

## Verification

- `npm test` → **61/61**. New tests:
  - *election settings*: creates an election with APC+PDP only, asserts the stored parties, that the upload form
    offers those parties and not the others, that the result is tied to the election, that a submission row is
    kept, and that the results list names the election;
  - *results comparison*: an agent limited to a ward and the collation team report different figures for the same
    unit, and the comparison page flags the discrepancy and names both sources;
  - *roles and users*: Add Role + permission grant, system roles refuse deletion, a user is given the Electoral
    Agent role only with an area (administrator + assignment created), and deleting the user removes that access;
  - `tests/config.test.js` now asserts the `elections` / `election_result_submissions` tables,
    `election_results.election_id`, `constituencies.registered_voters`, the `election.settings` permission and the
    seeded Electoral Agent role (which must not hold `election.publish`).
- Checkbox groups are normalised with `formList()` (a single value, an array, or a comma-joined string all work) —
  the test client posts arrays that `URLSearchParams` joins with commas.
