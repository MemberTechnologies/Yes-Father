# Stop cPanel's “local changes would be overwritten” error for good

Date: 2026-12-06 · Revision unchanged (`2026-12-06-r17`) — deployment tooling only

## Why it kept happening

The cPanel **Update from Remote** button runs a plain `git pull`. Git refuses to overwrite a *tracked* file
that differs in the working tree, so **any** drift inside the deployment blocks the pull:

- a file edited directly on the server (File Manager / FTP / cPanel editor),
- a checkout written with CRLF (`core.autocrlf` on the server) — every file then looks modified,
- a previous pull that was interrupted or auto-stashed and left the tree dirty.

Fixing it after the fact (`safe-pull.sh`) helped, but the button itself kept failing. This change makes the
button reliable and removes the drift automatically.

## The solution (three layers)

| Layer | What it does |
|---|---|
| **1. Repository setting** — `git config --local merge.autoStash true` + `rebase.autoStash true` (`safe-pull.sh --configure`) | cPanel's own `git pull` now **stashes the local edit, completes the pull and re-applies the edit** instead of aborting |
| **2. Cron job** — `scripts/install-autopull.sh` (every 10 min) | runs the deterministic flow: back up every conflicting file (`<file>.server.bak`) → restore it from the branch → pull fast-forward → **verify** `HEAD == origin/main`, no unmerged paths and no conflict markers → repair/force if needed → `npm install --omit=dev` when dependencies changed → `touch tmp/restart.txt` |
| **3. Line endings** — `core.autocrlf=false` + `.gitattributes * text=auto eol=lf` | kills the “CRLF looks like a local edit” class of the error |

`install-autopull.sh` writes the crontab entry itself when `crontab` is available, otherwise prints the exact
line for **cPanel → Cron Jobs**. `--remove` uninstalls it, `--print` only shows the line.

## `safe-pull.sh` modes

| Command | Behaviour |
|---|---|
| `--configure` | sets the git options and exits (one-time setup) |
| `--check` | read-only preflight: exit `1` and lists the files that would block a pull |
| (default) | repair → backup/reset conflicting files → pull → verify → deps → restart |
| `--repair` | repair a half-finished pull (unmerged paths / conflict markers) without pulling |

Environment: `BRANCH`, `HARD=1` (discard instead of `.bak`), `AUTO_INSTALL=1`, `RESTART=0|1`.
It is cron-safe: absolute-path aware, no TTY, exits non-zero on failure so the cron log shows it.

## Two real bugs found by testing (and fixed)

1. **Deleting a conflicting tracked file broke the pull.** With `merge.autoStash` enabled, the script's old
   “back up then `rm` the file” made git stash a *deletion*; re-applying it onto the new commit produced an
   **unmerged path**. Conflicting tracked files are now **restored from HEAD** (`git checkout -- <file>`)
   instead of deleted, so the tree is clean and the pull fast-forwards. Backup content is verified: the
   `.server.bak` holds the *server's* version, not the upstream one.
2. **Auto-stash conflicts leave `<<<<<<<` markers.** Because `merge.autoStash` can now complete a pull by
   re-applying a conflicting edit, the script detects marker files and unmerged paths and restores them from
   `origin/<branch>`, keeping the server copy as `.bak` — markers can never survive a run.

## Functional proof (throwaway repository, real git + real bash)

| Scenario | Result |
|---|---|
| 1. `--check` with a dirty file | exit **1**, “would block the pull: views/public/home.ejs” |
| 2. `--configure`, then a **plain `git pull`** (what the button runs) | exit **0**, `merge.autoStash=true` — no more “Aborting” |
| 3. `safe-pull` with a dirty file that upstream also changed | exit **0**, `HEAD == origin/main`, file = upstream, **backup = the server's edit**, tracked tree clean |
| 4. `--repair` on a tree left with auto-stash markers | markers before **true** → after **false**, file = upstream, tracked tree clean |
| 5. `install-autopull.sh --print` | valid line: `*/10 * * * * cd '<repo>' && AUTO_INSTALL=1 /bin/bash scripts/safe-pull.sh >> $HOME/safe-pull.log 2>&1 # yes-father-autopull` |
| 6. immediate re-run | exit **0**, `HEAD == origin/main`, nothing dirty (idempotent) |

Suite: **36/36 pass**, including two new checks that guard the auto-stash configuration, `--check`/`--repair`
modes, marker repair, the HEAD-restore behaviour, the restart hook, the cron helper and the LF policy.

## What to run on the server (once)

```bash
cd ~/yes-father
bash scripts/safe-pull.sh --configure   # makes the cPanel button safe
bash scripts/install-autopull.sh        # optional but recommended: self-healing deploys
bash scripts/safe-pull.sh               # clears the current dirty views/public/home.ejs
```

After that the button works, and even if a file is edited on the server the cron job backs it up, restores
the branch version, deploys, verifies and restarts the app within ten minutes.
