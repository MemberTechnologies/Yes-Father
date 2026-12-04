# RESULT — 4 December 2026 (seventh issue)

## Prompt

> "The super admin still did not login, they say invalid email or password." + `stderr.log` excerpt, and:
> "‘Join the Movement’ label in the header should be white. Commit all changes and push to main."

## 1. The log proves which form was used

Two facts from your `stderr.log`:

1. `[SEED] Super Admin created: super@yes-father.com` → **the seeded administrator email is
   `super@yes-father.com`** (taken from `SUPER_ADMIN_EMAIL` in `.env`; the password is
   `SUPER_ADMIN_PASSWORD`, because no "GENERATED credentials" block was printed).
2. There is **no `[AUTH] Admin sign-in failed …` line anywhere in the log**, although the deployed
   build (`[SEED] (Forgotten password? set SUPER_ADMIN_RESET_PASSWORD=true …)`) already contains that
   logging. The administrator handler can only fail through those logged branches, so **the
   `/admin/login` route was never reached**.

Combine that with the exact wording you quoted — *"Invalid email or password."* is the text of the
**supporter** login (`/login`); the **administrator** login says *"Invalid credentials."* — and the
conclusion is that the credentials were entered on the public supporter form, where administrators do
not exist (they live in a different table, `administrators` vs `users`).

Also confirmed healthy in the same log: `Listening on /usr/local/lsws/extapp-sock/…:_.sock` — LiteSpeed
is now correctly proxying to the Node app, and the schema bootstrap created all 25 tables.

### What to do (exact values)

1. Open **`https://wmca.online/admin/login`** — not `/login`.
2. Email: **`super@yes-father.com`** (exactly as printed by the seeder).
3. Password: the value of `SUPER_ADMIN_PASSWORD` in the server `.env`.
4. If that password is unknown or was mangled by the `.env` parser, reset it deliberately:
   ```dotenv
   SUPER_ADMIN_EMAIL=super@yes-father.com
   SUPER_ADMIN_PASSWORD=Membertech2026
   SUPER_ADMIN_RESET_PASSWORD=true
   ```
   Restart → `[SEED] SUPER_ADMIN_RESET_PASSWORD=true — password for super@yes-father.com was reset from .env.`
   → sign in → remove the flag → restart.

> **Why a password can silently fail:** in a `.env` file an unquoted `#` starts a comment and `$` may
> be expanded by some loaders. `SUPER_ADMIN_PASSWORD=Pa#ss123` becomes `Pa`. Use letters/digits (and
> `- _ . ! @`) only, or wrap the value in double quotes. This is now documented in `.env.example`.

## 2. So this can never be ambiguous again (code changes)

| Change | Effect |
|---|---|
| **Diagnostics on the supporter login** (`/login`) | Logs `[AUTH] Supporter sign-in failed — no account with that email address.` or `… password does not match the stored hash.` (masked email, attempt count, lock state) — the mirror of what `/admin/login` already logs. |
| **Administrator-email detection** | If an email that belongs to an `administrators` row is used on the supporter form, the user is told *"That is an administrator account. Please sign in at /admin/login."* and redirected there, with `[AUTH] Sign-in attempted on the SUPPORTER form with an ADMINISTRATOR email …` written to `stderr.log`. |
| **Discoverability** | The supporter sign-in page now shows *“Administrator? Sign in to the admin console”* linking to `/admin/login` (new `.auth-alt` style). The admin page already links back to the public site. |

Both login forms now explain every failure in `stderr.log`, so a failed attempt can no longer be
silent.

## 3. "Join the Movement" label is now white

Cause: the nav rule `.site-nav__menu a{color:var(--green-800)}` also matched the **CTA buttons**,
which live inside `.site-nav__menu` — so the primary button rendered green text on its green
background.

```css
/* scoped to the link list only */
.site-nav__menu ul a{color:var(--green-800);font-weight:700;…}
/* CTA buttons keep their own colours */
.site-nav__cta .btn--primary{color:#fff;background:var(--green-700);border-color:var(--green-700);}
.site-nav__cta .btn--primary:hover{color:#fff;background:var(--green-800);}
.site-nav__cta .btn--outline{color:var(--green-700);border-color:var(--green-700);}
.site-nav__cta .btn--outline:hover{color:#fff;background:var(--green-700);}
```

So **“Join the Movement” is white**, “Sign In” stays an outlined green button, and the nav links keep
their bold-green / gold hover-active treatment.

## 4. Verified

- `node --check app.js` → OK.
- `login.ejs` renders; assertions confirm the `/admin/login` link, the scoped `ul a` nav rule (old
  unscoped rule gone), the `.site-nav__cta .btn--primary{color:#fff}` rule, and that “Join the
  Movement” sits inside `.site-nav__cta`.
- `.env.example` documents the `.env` password-quoting pitfall and the reset flag.
