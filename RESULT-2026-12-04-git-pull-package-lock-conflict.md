# RESULT — 4 December 2026 (fifth issue)

## Prompt

> "I am getting this error when I try to update from remote from git version control in cPanel: “‘/usr/local/cpanel/3rdparty/bin/git’ reported error code 1 … error: The following untracked working tree files would be overwritten by merge: **package-lock.json**. Please move or remove them before you merge. Aborting."

## Cause

`package-lock.json` existed on the server **untracked** — it was created there the first time
`npm install` ran (visible in the earlier "Index of /" listing, dated before the file was ever
committed). My previous commit then added `package-lock.json` to the repository, so the merge would
have had to write a file that already existed on disk but was not in Git's index. Git always refuses
that, to avoid destroying work it knows nothing about.

It is **not** a code or permission problem, and nothing was lost: `Aborting` means the merge applied
nothing.

## Fix — applied in the repository (no server-side file surgery needed)

`package-lock.json` is now **untracked and git-ignored**:

```bash
git rm --cached package-lock.json      # keeps the local file, removes it from Git
# .gitignore
package-lock.json
npm-shrinkwrap.json
```

Why this instead of tracking it:

- cPanel/LiteSpeed runs `npm install` on the account, which **rewrites** the lockfile for that
  platform and npm version. A tracked lockfile therefore becomes a locally-modified file, and the
  *next* pull fails with "Your local changes to package-lock.json would be overwritten".
- The lockfile generated on this Windows machine is not the one the Linux host should use anyway
  (even though it lists every `@img/sharp-*` platform package).
- Dependencies stay pinned by the major ranges in `package.json` (`express ^4`, `sequelize ^6`, …).

Because the file is no longer in the incoming tree, your next **Update from Remote** is a clean
fast-forward: Git does not need to touch the server's existing `package-lock.json` at all.

## What to do now

1. cPanel → **Git™ Version Control → Manage → Update from Remote** (nothing to delete).
2. If `package.json` changed, run **npm install** in *Setup Node.js App*.
3. **Restart** the application.
4. Confirm `https://wmca.online/healthz` returns `"database": "connected"`.

### If any other file ever blocks a pull

The message always names the exact files. Rename or delete only those, then pull again:

```bash
git status --short          # what is in the way
mv <listed-file> <listed-file>.bak
git pull origin main
```

cPanel without a terminal: **File Manager → application root → rename/delete the listed file →
Git Version Control → Update from Remote**. This is now also documented in the README under
*“Updating the deployment”*.

## Verified

- `git ls-tree -r --name-only origin/main` no longer contains `package-lock.json` after this push.
- The local `package-lock.json` is still on disk (used by local installs) and is ignored by Git.
- `.gitignore` also covers `npm-shrinkwrap.json` for the same reason.
