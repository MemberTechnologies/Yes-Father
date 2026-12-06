# cPanel “Update from Remote” blocked by a modified `app.js`

Date: 2026-12-06 · Revision `2026-12-06-r15` (unchanged — this is a deployment fix, not an app change)

## The error

```
Error: (XID ccrprx) "/usr/local/cpanel/3rdparty/bin/git" reported error code "1" when it ended:
error: Your local changes to the following files would be overwritten by merge:
        app.js
Please commit your changes or stash them before you merge.
Aborting
```

## Root cause

`app.js` in the **deployment** differs from the version Git has committed. `git pull` (which is all the
cPanel button runs) will not overwrite a locally modified tracked file, so it aborts before doing anything.
The repository itself is healthy — the last commit (`7ad3366`) is fine and the same pull succeeds on a clean
checkout. Typical ways the server copy diverges: a manual edit over File Manager/FTP, an editor with
unsaved buffers, or a file left modified by an earlier interrupted update.

## What was changed

1. **`scripts/safe-pull.sh` hardened** (it was the earlier helper; it now covers the whole failure surface):

   | Step | Before | Now |
   |---|---|---|
   | incoming commits | not shown | `git log --oneline HEAD..origin/<branch>` |
   | tracked modifications | backed up + removed | same, plus locally **deleted** files |
   | untracked collisions | **not handled** | detected with `git ls-files --others` ∩ `git ls-tree origin/<branch>` and backed up too |
   | pull | `--ff-only`, merge fallback | same, plus `--no-edit` |
   | verification | none | prints `HEAD=… origin/<branch>=…` and warns on a mismatch |
   | dependencies | none | reminds `npm install --omit=dev` when `package.json` changed |
   | escape hatch | none | `HARD=1` discards instead of keeping `.bak` |

2. **`.gitignore`** now ignores `*.server.bak`, so the backups can never block a later update.
3. **README** has a rewritten, step-by-step recovery section (inspect → helper → manual → cPanel-only → hard
   reset → restart + `/healthz` verification).
4. **Test guard**: `tests/config.test.js` asserts the helper keeps the fetch, the `.server.bak` backup, the
   fast-forward pull, untracked-collision handling, the HEAD verification and the `npm install` reminder.

## Evidence (throwaway repository, reproduces the failure)

```
=== 1. plain git pull ===
error: Your local changes to the following files would be overwritten by merge:
        app.js
error: The following untracked working tree files would be overwritten by merge:
        extras/notes.js
Aborting
plain pull exit code: 1

=== 2. bash scripts/safe-pull.sh ===
[safe-pull] commits to pull: 1
1108afd feat: app + notes + package.json
[safe-pull] locally modified tracked files:
  app.js
[safe-pull]   backed up -> app.js.server.bak
[safe-pull] untracked files that the update would overwrite:
  extras/notes.js
[safe-pull]   backed up -> extras/notes.js.server.bak
[safe-pull] pulling…
Fast-forward
[safe-pull] HEAD=1108afd  origin/main=1108afd
[safe-pull] package.json/package-lock.json changed → run: npm install --omit=dev
script exit code: 0

=== 3. results ===
app.js      : v2 app from upstream          # upstream version wins
app.js bak? : True -> v1 app EDITED DIRECTLY ON THE SERVER
```

Full suite after the change: **26/26 pass**.

## What to run on the server now

```bash
cd ~/yes-father                     # the path from cPanel → Git™ Version Control → Manage
git status --short                  # confirm only app.js (and maybe others) are modified
git diff -- app.js | head -80       # see whether the server edit must be kept
bash scripts/safe-pull.sh           # backs up, pulls, verifies HEAD == origin/main
```

No terminal available? **File Manager → application root → rename `app.js` to `app.js.server.bak` →
Git™ Version Control → Manage → Update from Remote.**

Then:

```bash
# only if package.json/package-lock.json changed
npm install --omit=dev
```

cPanel → **Setup Node.js App → Restart**, and confirm:

```bash
curl -s https://yes-father.com/healthz | grep -o '"revision":"[^"]*"'
# → "revision":"2026-12-06-r15"
```

Finally diff the backup (`git diff --no-index app.js app.js.server.bak`) and fold anything worth keeping into
`.env` or the repo, then delete the `*.server.bak` files.
