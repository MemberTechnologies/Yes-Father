# RESULT — 4 December 2026 (second issue)

## Prompt

> "I have installed the SSL Certificate on the domain, but I am still getting this error when I visit wmca.online: **Index of /** — Directory public, Directory tmp, Directory views, [TXT] app.js 139k, File package-lock.json 78k, File package.json 1k, File RESULT-2026-12-04-site-not-loading.md 8k. Proudly Served by LiteSpeed Web Server at wmca.online Port 443"

## TL;DR

The SSL certificate worked and DNS now reaches the right server, **but the domain is not routed to the Node application.** cPanel/LiteSpeed is serving the project folder as ordinary static files, so with no `index.html` you get the auto-generated "Index of /" listing. On shared hosting, uploading `app.js` does nothing until the app is registered in **cPanel → Setup Node.js App** (Phusion Passenger / LiteSpeed Node manager).

There was also a **latent code bug** that would have made the next step fail with a 503: the app ran `parseInt(process.env.PORT, 10) || 3000`, and Passenger hands the app a **unix socket path** in `PORT`, which `parseInt` turns into `NaN` → the app would have listened on 3000 while Passenger asked the socket. That is fixed in this commit.

## Evidence (probed over HTTPS from this machine)

| URL | HTTP | Meaning |
|---|---|---|
| `https://wmca.online/` | `200` (listing) | LiteSpeed serves the docroot as static files; no Node process involved |
| `https://wmca.online/app.js` | **`200`** | Full application source downloadable by anyone |
| `https://wmca.online/package.json` | **`200`** | Dependency list exposed |
| `https://wmca.online/views/admin/login.ejs` | **`200`** | Templates/admin routes exposed |
| `https://wmca.online/RESULT-...md` | **`200`** | Documentation exposed |
| `https://wmca.online/.gitignore` | **`200`** | Dotfile not blocked |
| `https://wmca.online/.env` | `403` | Blocked by the host's dotfile rule — **no secret leak** |
| `https://wmca.online/.git/config` | `403` | `.git` not exposed |
| `https://wmca.online/tmp/` | `200` | Directory listing |
| `https://wmca.online/node_modules/` | `403` | The folder exists (so `npm install` already ran); the host blocks its listing |
| Response header | `server: LiteSpeed` | Confirms LiteSpeed/Apache shared hosting, not a Node listener |

**Conclusion:** DNS and SSL are fine. Nothing is proxying to Node. `node_modules` already exists on the server, so `npm install` has been run — only the Passenger app registration is missing.

## Security impact (fix promptly)

Your source code is currently downloadable. There is **no credential leak** (`.env` and `.git` return `403`, and the repository contains no keys — verified by scan in the previous RESULT), so no password rotation is needed. But exposing `app.js` and `views/` reveals all admin routes and logic. This commit adds a root `.htaccess` that disables listings and blocks those files; it only takes effect once you upload it.

## The fix — register the Node app in cPanel

1. **Move the application out of the web root.** In cPanel **File Manager**, create a folder next to
   `public_html` (e.g. `/home/<user>/yes-father`) and move `app.js`, `package.json`,
   `package-lock.json`, `views/`, `public/`, `.env`, `.htaccess` there. (Keeping the code inside
   `public_html` means anyone can still download it whenever the proxy is misconfigured.)
2. **cPanel → Setup Node.js App → Create Application**
   - Node.js version: **20 or newer**
   - Application mode: **Production**
   - Application root: `yes-father` (the folder from step 1)
   - Application URL: `wmca.online`
   - Application startup file: `app.js`
   - **Create**
3. In the same screen: **Run NPM Install** (installs dependencies into that root), then **Restart**.
4. **Create the database**: cPanel → **MySQL Databases** → create DB + user (cPanel prefixes them,
   e.g. `membertech_yes-father_db` / `membertech_yes-father_user`), add the user to the DB with ALL
   PRIVILEGES. Import your schema/dump through **phpMyAdmin** if you have one.
5. **`.env` in the application root** (readable by Node, blocked from the web):
   ```
   NODE_ENV=production
   APP_URL=https://wmca.online
   DOMAIN=wmca.online
   DB_HOST=127.0.0.1
   DB_NAME=membertech_yes-father_db
   DB_USER=membertech_yes-father_user
   DB_PASSWORD=...
   SESSION_SECRET=<64 hex chars>
   # Leave PORT unset for Passenger — cPanel/Passenger supplies it.
   ```
6. **Restart** the app, then open `https://wmca.online/healthz`. Success looks like:
   ```json
   { "status": "ok", "env": "production", "database": "connected", ... }
   ```
7. Optional: keep the domain's **document root** pointed at the app's `public/` folder so static
   media is served directly by LiteSpeed if the proxy is ever bypassed.

## Code changes in this commit

1. **`PORT` now accepts a unix socket path.** Passenger/LiteSpeed pass the socket in `PORT`; the old
   `parseInt(PORT, 10) || 3000` silently discarded it and bound 3000 instead, which the proxy never
   reaches (the usual cPanel "application could not be started / 503"). New logic:
   - numeric `PORT` → listen on `HOST:PORT` (VPS / PM2 / plain `node`);
   - non-numeric `PORT` → treat as a socket path and `app.listen(path)` (HOST omitted);
   - unset → `0.0.0.0:3000`.
   Verified locally for all three cases:
   `PORT=/tmp/passenger-test.sock` → `portIsSocketPath: true, port: "/tmp/passenger-test.sock"`;
   `PORT=8080` → `port: 8080, portIsSocketPath: false, host: "0.0.0.0"`; unset → `port: 3000`.
2. **Startup log records the listening mode** (`port`, `portIsSocketPath`, and the resolved bind
   address or socket path), so `stderr.log` immediately shows whether the proxy socket was honoured.
3. **`.htaccess` (new, project root).** Disables directory listings (`Options -Indexes`) and denies
   direct download of dotfiles, `app.js`, `package.json`, `*.md`, `*.log`, `*.sql`, plus the
   `/views`, `/tmp` and `/node_modules` trees. Protects you while the folder is web-reachable.
4. **README** gained a "Deployment (cPanel / LiteSpeed / Passenger)" section.
5. **`EACCES` listen-error message** now also mentions socket-path permissions.

## Verification checklist after deploying

| Step | Expected |
|---|---|
| `https://wmca.online/` | The campaign home page, **not** "Index of /" |
| `https://wmca.online/healthz` | `200` with `"database": "connected"` |
| `https://wmca.online/app.js` | `403` (after uploading `.htaccess`, or once the proxy is registered) |
| `https://wmca.online/.env` | `403` |
| `stderr.log` in the app root | `[STARTUP] ... "portIsSocketPath": true, "port": "/tmp/..."` then `[SERVER] Listening on ...` |
| `https://wmca.online/admin/login` | Admin sign-in form renders |

## Troubleshooting

- **Still "Index of /"** → the Node app is not registered for that URL, or the app root in cPanel
  does not contain `app.js`. Recheck *Application root* + *startup file*, then Restart.
- **`503 Service Unavailable` / "Web application could not be started"** → read `stderr.log`; the
  most common causes are a missing `.env` (SESSION_SECRET is mandatory, ≥ 32 chars), a wrong DB
  password (now logged explicitly), or a Node version below 20.
- **`500` immediately after adding `.htaccess`** → your host forbids `Options` overrides; comment
  out the `Options -Indexes` line and keep the `<FilesMatch>` / `RedirectMatch` rules.
- **Home page loads but CSS/images missing** → point the domain's document root at `public/` or
  confirm `public/` was moved with the app.
- **Blank page / 502 after a restart** → check that `PORT` is *not* hard-coded in `.env` for
  Passenger.

## What I could not verify from here

No cPanel/SSH access, so I could not create the Node app, database or `.env` on the server, and I
cannot read the server's `stderr.log`. Every probe above was made anonymously over HTTPS.
