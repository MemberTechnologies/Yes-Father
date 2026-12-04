# RESULT — 4 December 2026 (sixth issue)

## Prompt

> "Super admin is seeded successfully but login is not working. I am always receiving 'Invalid username or password' error. The word spacing in the site-nav_brand is too much, make Yes Father bigger and the characters to be wider so that the width will be equal to Gov. H.I. Alia 2027-2031. Also use Solid colors."

## 1. Admin login — what the message really means

The admin route has always replied with **"Invalid credentials."** (`app.js`, `/admin/login`). It is
produced in two cases only:

| Case | Old behaviour |
|---|---|
| No administrator row with that email | generic "Invalid credentials." — no clue which part failed |
| `bcrypt.compare()` mismatch | generic "Invalid credentials." + 5-attempt lockout |

The seed itself is fine (you saw `[SEED] Super Admin created: …`), so the failure is one of:

1. **Wrong email** — e.g. the account was created as `superadmin@yes-father.com` (because the server
   `.env` still had `APP_URL=https://yes-father.com` when it was generated) while you are typing
   `superadmin@wmca.online`.
2. **Wrong password** — the generated password (`Yf!` + 18 random hex chars) is easy to mistype, and
   the `.env` value may not be what you think it is.
3. **Disabled account** — the route *never checked* `isActive`, so a disabled admin now gets an
   explicit message instead of a silent redirect loop.

### What was added

1. **Diagnostics in `stderr.log`** for every failed attempt — masked email (`su****@domain.tld`), the
   admin id, the attempt count, and a hint to the fix:
   ```
   [AUTH] Admin sign-in failed — no administrator with that email address. {"email":"su********@yes-father.com", …}
   [AUTH] Admin sign-in failed — password does not match the stored hash. {"adminId":1,"attempts":1,…}
   [AUTH] Admin sign-in blocked — the administrator account is disabled. {"adminId":1,…}
   ```
2. **`isActive` is now enforced** at sign-in (previously a disabled admin could still authenticate).
3. **Recovery without any terminal** — new env flag:
   ```dotenv
   SUPER_ADMIN_EMAIL=you@example.com
   SUPER_ADMIN_PASSWORD=YourNewPassword123
   SUPER_ADMIN_RESET_PASSWORD=true
   ```
   On the next boot:
   ```
   [SEED] SUPER_ADMIN_RESET_PASSWORD=true — password for you@example.com was reset from .env.
   [SEED] Sign in now, then REMOVE SUPER_ADMIN_RESET_PASSWORD from .env and restart.
   ```
   It also re-activates the account, clears `lockedUntil` / `loginAttempts`, forces
   `isSuperAdmin = true` and re-links the `super-admin` role. Remove the flag afterwards so a
   password you later change in the UI is never overwritten.
4. **CLI helper** — `scripts/set-admin-password.js` (works in cPanel → Terminal):
   ```bash
   node scripts/set-admin-password.js --list                        # which accounts exist?
   node scripts/set-admin-password.js you@example.com 'NewPass123'   # reset the password
   node scripts/set-admin-password.js you@example.com 'NewPass123' --create --name "Super Admin"
   ```
   `--list` prints id, email, name, super-admin/active flags, lock state and last login — the fastest
   way to see which email address was actually seeded.

### Recommended fix for you

1. In the application root, run `node scripts/set-admin-password.js --list` (if Terminal exists) —
   it prints the exact seeded email.
2. Or simply add the three lines above with `SUPER_ADMIN_RESET_PASSWORD=true`, restart, sign in,
   then delete the flag and restart again.

## 2. Header wordmark — exact width, wider letters, solid colours

The old rule stretched both lines with `text-align-last: justify`, which dumped all the slack into
the single space inside "Yes Father" — hence the huge word gap. It is replaced by a **runtime
fit**: `public-nav.ejs` measures the natural width of "YES FATHER" and of "Gov. H.I. Alia 2027–2031",
then adds exactly `(target − natural) / characters` of `letter-spacing` to the wordmark. The letters
get wider, the word gap stays normal, and both lines end at the same x-position.

```js
const target = measure(sub);          // width of the subtitle line
const natural = measure(main);        // width of the wordmark at letter-spacing:0
main.style.letterSpacing = ((target - natural) / chars).toFixed(2) + 'px';
```
It re-runs on `document.fonts.ready`, `load` and `resize`, so it is correct after the webfont arrives
and after orientation changes.

Typography changes: `.site-nav__title-main{font-size:1.55rem;font-weight:900;text-transform:uppercase;
color:var(--green-800)}` (was `1.02rem` with a gradient), subtitle `0.6rem` in `var(--ink-500)`.
Mobile: `1.2rem` / `0.52rem`.

**Solid colours (gradient text removed everywhere):**

| Element | Before | Now |
|---|---|---|
| Header wordmark | green→gold gradient text | solid `var(--green-800)` |
| Hero "YES FATHER" | white→gold→white gradient text | solid `#fff` + soft shadow |
| Auth-card brand | white→gold gradient text | solid `var(--gold-400)`, uppercase |

## 3. Verified

- `node --check app.js` and `node --check scripts/set-admin-password.js` → OK.
- Inline scripts of `public-nav.ejs` / `public-footer.ejs` re-parsed with `new Function()` → valid.
- `home.ejs` renders; assertions confirm **no `linear-gradient` / `background-clip` remains on the
  wordmark or hero brand**, the fit script and the updated subtitle text are present.
- `scripts/set-admin-password.js --list` fails gracefully without MySQL
  (`Failed: connect ECONNREFUSED 127.0.0.1:3306`) instead of throwing a stack trace.

## 4. Notes

- `SUPER_ADMIN_RESET_PASSWORD` is documented in `.env.example` (default `false`).
- Login lockout still applies after 5 bad passwords (15 minutes); the reset flag also clears it.
- Nothing about the seed changed: the account is only created when none exists for the configured
  email, otherwise it is left alone unless the reset flag is set.
