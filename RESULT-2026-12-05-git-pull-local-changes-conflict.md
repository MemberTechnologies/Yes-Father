# RESULT — 5 December 2026 (fourteenth issue) — cPanel pull blocked by a local change

## Prompt

> "When I try to update from remote in my cpanel's git version control, I get: `error: Your local
> changes to the following files would be overwritten by merge: views/partials/public-header.ejs.
> Please commit your changes or stash them before you merge. Aborting"

## Cause

`views/partials/public-header.ejs` is a **tracked** file and it had been **modified in the server's work
tree**, so `git pull` refused to overwrite it. Nothing is wrong in the repository — Git is protecting a
change it cannot verify.

Two realistic origins:

1. The file was edited on the host (manual tweak, upload, or a copy from an older deployment).
2. A previous aborted merge/checkout left it modified, often just a **line-ending** difference
   (CRLF written on Windows vs LF in the repository).

## Immediate unblock (server side — pick one)

**A. Keep the server copy, then pull (terminal):**

```bash
cd ~/yes-father
mv views/partials/public-header.ejs views/partials/public-header.ejs.server.bak
git pull origin main
```

**B. Back up every locally changed tracked file, then pull:**

```bash
bash scripts/safe-pull.sh      # new helper, see below
```

**C. Discard all local changes (server edits not needed):**

```bash
git fetch origin main
git reset --hard origin/main
git clean -fd -e node_modules -e .env -e stderr.log -e public/uploads
```

**D. No terminal?** File Manager → application root → rename the file named in the error to
`*.server.bak` → Git Version Control → **Update from Remote**.

After the pull: **Restart** the app in *Setup Node.js App*.

## What was added to the repository to stop this recurring

| Change | Why |
|---|---|
| **`.gitattributes`** — `* text=auto eol=lf`, plus explicit `binary` rules for images/video/fonts and `*.svg text` | Forces LF on checkout, so a Windows-authored commit can no longer leave CRLF in the repo and produce phantom "local changes" on the Linux host. Verified with `git add --renormalize .`: it touched **no** existing file (all blobs were already LF), so this is a zero-diff guard |
| **`scripts/safe-pull.sh`** | Optional helper for cPanel Terminal: fetches, copies every locally modified tracked file to `<file>.server.bak`, removes it so the merge can write it, then pulls (`--ff-only`, merge fallback) and reminds you to restart |
| **README → *"Your local changes … would be overwritten by merge"*** | Documents all four routes above plus the rule: content belongs in the database (Website Config, news, manifesto…), secrets in `.env`, everything else in Git — never edit tracked files on the host |

## Verification

| Check | Result |
|---|---|
| `git add --renormalize .` after adding `.gitattributes` | only `.gitattributes` staged → **no content or line-ending changes** to existing files |
| Application code | untouched (this change is tooling/docs only) |
| `scripts/safe-pull.sh` | POSIX `bash`; run explicitly with `bash scripts/safe-pull.sh` so it works even when the executable bit is not preserved |

## Notes

* `.env`, `stderr.log`, `node_modules/` and `public/uploads/**` are git-ignored, so they can never cause
  this conflict.
* If you *did* customise `public-header.ejs` on the server deliberately, keep the `.server.bak` copy and
  re-apply your tweak **in the repository** (or move the change into a setting), then pull again.
