# RESULT — 2026-12-06 — Profile-picture compressor

Revision: **`2026-12-06-r22`** · Test suite: **50/50 passing** (Laragon MySQL 8.4.3 + Mailpit 1.22.3)

## What was asked

Compress uploaded profile pictures **before saving** them.

## What changed (`app.js`)

- **Nothing uncompressed reaches the disk any more.** `avatarUpload` is now a dedicated multer instance using
  `multer.memoryStorage()` with its own limits (`AVATAR_MAX_UPLOAD_BYTES`, one file, images only), replacing
  the previous disk-storage path that saved the raw upload and then made a thumbnail beside it.
- **`saveCompressedAvatar(file)`** does the compression with sharp and stores only the optimised result:
  `rotate()` (EXIF orientation) → `resize(AVATAR_MAX_DIMENSION², fit:'cover', position: sharp.strategy.attention)`
  → `webp({ quality: AVATAR_WEBP_QUALITY, effort: 4 })` → written as
  `public/uploads/avatars/avatar-<timestamp>-<id>.webp`. Re-encoding also strips EXIF/GPS metadata.
  It returns `{ publicPath, bytes, originalBytes, width, height }` and logs
  `[UPLOAD] Profile picture compressed: n KB → m KB (−p%), 512×512 WebP q82.`
- **Config knobs** (optional, `.env`): `AVATAR_MAX_DIMENSION` (128–1024, default **512**),
  `AVATAR_WEBP_QUALITY` (40–95, default **82**), `AVATAR_MAX_UPLOAD_MB` (1–50, default **10**, rejected
  before compression so memory stays bounded). Documented in `.env.example`.
- **Both routes use it**: `POST /account/avatar` (supporters) and the avatar branch of `POST /admin/profile`.
  A decode failure now shows “That picture could not be processed…” and leaves the previous avatar intact —
  a corrupt file is never stored. The old `profileUpload`/`uploadTarget` avatar plumbing is gone.
- **`deleteAvatarFile()` is now async with a short retry** (Windows can hold a handle right after sharp reads
  the file, which previously swallowed the unlink). Call sites `await` it; failures are logged, not silent.

## Verification

- `npm test` → **50/50**. The avatar test now uploads a generated **1600×1200 JPEG** and asserts:
  the stored path ends in `.webp`, exactly **one** new file is written to `public/uploads/avatars`,
  it is smaller than a quarter of the source (and < 120 KB), `sharp.metadata()` reports
  `format: webp`, **512×512**, the page renders it, and removing the photo clears the column **and deletes the
  file** (the avatars folder is empty again after the run).
- Manual check: `public/uploads/avatars` contains only `.gitkeep` after the suite; the stray pre-fix
  `uploads/media/*-avatar.png` artefact was removed.

## Deploy

`bash scripts/safe-pull.sh`, restart the app in cPanel, confirm `/healthz` → `2026-12-06-r22`. No migration is
needed (`users.avatar_path` already exists); existing avatars keep working and are replaced by compressed ones
the next time each supporter uploads.
