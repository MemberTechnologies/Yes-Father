# RESULT — 4 December 2026

## Prompt

> "The site is not loading. It says 'This site can't be reached — wmca.online took too long to respond … ERR_CONNECTION_TIMED_OUT'. I am temporarily using the domain wmca.online. There is no stderr.log. Please ensure that all errors are logged in stderr.log so as to identify the exact issue."

## TL;DR — the application is not the problem

**`wmca.online` is still parked at Namecheap. No DNS record points at any server running this app, and the app is not running on this PC either.** Because the apex domain has no HTTPS listener, the browser's HTTPS attempt is silently dropped, which Chrome reports as `ERR_CONNECTION_TIMED_OUT` ("took too long to respond").

## Evidence (collected from this machine, 4 Dec 2026)

| Test | Result | Meaning |
|---|---|---|
| `Resolve-DnsName wmca.online` (apex) | `A 162.255.119.233` | Namecheap **URL-Forward** IP, not a hosting IP |
| `GET http://wmca.online` | `302` → `http://www.wmca.online/`, `Server: namecheap-nginx`, `X-Served-By: Namecheap URL Forward` | Apex only *redirects*; it serves no site |
| `GET https://wmca.online` | **connection timed out** (port 443 closed/filtered on 162.255.119.233) | Exactly the browser error |
| `Resolve-DnsName www.wmca.online` | `203.161.32.251`, `104.219.250.36` → `nc-ph-3791.web-hosting.com`, `nc-ph-3812.web-hosting.com` | Namecheap **shared-hosting parking** servers |
| `GET https://www.wmca.online` | `200`, body = parked-domain page ("Send the parked domain's origin as the referrer …") | `www` is **parked**, not serving the app |
| `Resolve-DnsName yes-father.com` | **no A record** | The other domain is not configured either |
| Local `node` processes / port 3000 / ports 80 & 443 | **nothing listening**; no MySQL service installed | The app is **not running on this PC** |
| Public IP of this PC | `197.211.52.6` (residential ISP, dynamic) | Not a suitable web host without port-forwarding |

### Why "timed out" and not "refused" or "404"

`https://wmca.online` → `162.255.119.233:443`. That host has **no listener on 443** and does not answer the TCP SYN, so the connection hangs until the browser gives up → `ERR_CONNECTION_TIMED_OUT`. A refused connection, a 404 or a 502 would all have pointed at the app or the proxy; a timeout points at **DNS/routing**, i.e. nothing ever reached a web server.

## Fix — point the domain at the server that runs the app

### Scenario A — the app is on Namecheap cPanel/Stellar shared hosting (most likely, given `DB_NAME=membertech_yes-father_db`)

1. cPanel → **Domains** (or **Zone Editor**) → `wmca.online` → **remove the URL-Forward / Redirect record** for the apex.
2. Add/adjust the records so both names reach the hosting account:
   - `A` record `wmca.online` → the **server IP shown in cPanel** (currently `203.161.32.251`).
   - `A` record `www` → the same IP (or a `CNAME www → wmca.online`).
3. cPanel → **SSL/TLS Status** → **Run AutoSSL** so a certificate covers `wmca.online` **and** `www.wmca.online`. Without an apex certificate, HTTPS will change from "timeout" to "certificate error".
4. cPanel → **Setup Node.js App** (Phusion Passenger / LiteSpeed):
   - Application root: the folder where this repository was uploaded.
   - Startup file: `app.js`, Node version ≥ 20.
   - **Stop → Run NPM Install → Restart.** Passenger injects its own port, so do **not** hard-code `PORT` in `.env` for this setup.
   - Import the database via **phpMyAdmin** and set `DB_NAME`/`DB_USER`/`DB_PASSWORD` (cPanel prefixes both with the account name, e.g. `membertech_yes-father_db`).
5. Open `https://wmca.online/healthz`. A JSON body with `"database": "connected"` means the app is live; a 503 or an error page means the app or DB is down — and **`stderr.log` in the application root will now say exactly which**.

### Scenario B — the app is on a VPS (Ubuntu/Debian, nginx)

1. `A` record `wmca.online` → VPS public IP; `A` record `www` → same IP. Remove any Namecheap URL-Forward record.
2. Open the firewall: `sudo ufw allow 80,443/tcp` **and** the provider's security group.
3. Run the app under a supervisor so it restarts on crash:
   `pm2 start app.js --name yes-father` (or a systemd unit). The app now also appends every error to `stderr.log` by itself.
4. nginx reverse proxy:
   ```nginx
   server {
     server_name wmca.online www.wmca.online;
     location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
     }
   }
   ```
5. `sudo certbot --nginx -d wmca.online -d www.wmca.online`
6. Verify `https://wmca.online/healthz`.

### Also set in `.env` once the domain is live

```
APP_URL=https://wmca.online
DOMAIN=wmca.online
NODE_ENV=production
```

`APP_URL` is used in outgoing email links and in the startup banner, so it must match the domain users actually visit.

## What changed in the code (this commit)

1. **`stderr.log` — durable error log (project root).** Every `console.error` / `warn` / `log` / `info` call is mirrored with an ISO timestamp and level into `stderr.log`, so nothing is lost when the app is started by a hosting panel, cron, PM2 or systemd. It rotates automatically to `stderr.log.1` at 5 MB (`STDERR_LOG_MAX_MB` overrides the limit). The file is git-ignored (`stderr.log*`).
2. **Process safety nets.** `uncaughtException` (logged, then exit 1), `unhandledRejection` (logged, process kept alive so the site stays up), and `SIGINT` / `SIGTERM` / `exit` shutdown records.
3. **Startup diagnostics.** A `[STARTUP]` line records app name, Node version, PID, platform, cwd, `NODE_ENV`, `HOST`, `PORT`, `APP_URL`, the DB target (`host:port/name`, never the password) and the log path.
4. **Listen-error capture.** `EADDRINUSE`, `EACCES`, `EADDRNOTAVAIL` and `clientError` are logged with an actionable explanation instead of crashing with an unhandled `'error'` event.
5. **Database failure explanation.** A failed `sequelize.authenticate()` logs the Sequelize stack *plus* a line naming the `DB_*` values to check.
6. **`HOST` support** (`0.0.0.0` by default) so the app is reachable from a reverse proxy and from outside the machine; `HOST=127.0.0.1` restricts it to proxy-local access.
7. **Request-context error logging.** The Express error handler now logs method, URL, IP, admin/user id, status code and stack for every unhandled request error.
8. **New `GET /healthz` endpoint.** JSON response with `status`, `app`, `env`, `pid`, `node`, `uptimeSeconds`, `time` and `database`; HTTP 200 when MySQL answers, HTTP 503 when it does not. No secrets are exposed.

## How to read the log

```bash
tail -f stderr.log                        # live (Linux/macOS)
Get-Content stderr.log -Tail 50 -Wait     # Windows PowerShell
grep -E '\[(ERROR|FATAL)\]' stderr.log    # failures only
```

A failed boot now looks like this (reproduced on this PC, which has no MySQL installed):

```
[2026-12-04T13:01:55.123Z] [INFO] [STARTUP] Booting application {"node":"v26.13.1","host":"0.0.0.0","port":3000,"database":"127.0.0.1:3306/membertech_yes-father_db", ...}
[2026-12-04T13:01:55.145Z] [ERROR] [FATAL] Startup failed — the site will not respond until this is fixed: SequelizeConnectionRefusedError: connect ECONNREFUSED 127.0.0.1:3306
    at ConnectionManager.connect (.../sequelize/lib/dialects/mysql/connection-manager.js:92:17)
    ...
[2026-12-04T13:01:55.147Z] [ERROR] [FATAL] Database connection failed. Check DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD, ...
[2026-12-04T13:01:55.149Z] [WARN] [SHUTDOWN] Process exiting with code 1.
```

## What I could not do from here

- No SSH/cPanel access to your server: the DNS records, AutoSSL certificate and Node app start must be applied there (steps above).
- No MySQL on this PC, so the app cannot be booted locally to render pages.

## Convention going forward

Every prompt now gets its own `RESULT-YYYY-MM-DD-<topic>.md` file in the project root (this is the first one), committed together with the change it documents.
