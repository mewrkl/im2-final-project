# ADR-0002: Session-cookie authentication over JWT, bcryptjs, two-guard RBAC

- **Status:** Accepted
- **Date:** 2026-07-07
- **Related:** PRD §5.10, A4 (auth hardening), D-roles (§2); ADR-0003;
  pre-architecture review blindspot #8, #9

## Context

Two authenticated roles (Staff, Administrator), single tenant, single machine.
The SPA and API are same-origin in both dev (Vite proxies `/api` to Express)
and prod (Express serves `client/dist`) — so no cross-origin auth problem
exists. Development happens on Windows, where native Node modules routinely
fail to build.

## Decision

- **`express-session`** with an httpOnly, `sameSite: 'lax'` cookie;
  `secure: true` only in production (a secure cookie over dev http is silently
  dropped and login "mysteriously" fails). **[Assumption]** `lax` is adequate:
  the app is never embedded cross-site, and lax still blocks CSRF on
  state-changing POSTs from foreign origins.
- **Passwords hashed with `bcryptjs`, cost 10** — pure-JS, avoids node-gyp
  build failures on Windows; verifies the same `$2b$10$` hashes as native
  bcrypt. Plaintext is never stored or logged.
- **Two guards:** `requireAuth` (401 when no session user) on everything
  except login; `requireAdmin` (403 when `role !== 'Administrator'`) on
  reports, staff management, and settings. Enforced server-side; the client
  merely hides what the server already forbids.
- **Login** rejects `Staff_Users.is_active = 0`. The session payload holds
  only `{ staff_id, username, full_name, role }`.
- Per A4: no account lockout or 2FA in v1 (not required by the proposal).
- **No CORS middleware** — same-origin by construction; adding CORS would be
  dead code and a misconfiguration surface.

## Consequences

Sessions are revocable at the server (delete the row), there is no token for
page scripts to leak (httpOnly), and there is no refresh-token machinery to
build or defend. The cost — server-side session state — is what ADR-0003
addresses.

Rejected alternatives:
- **JWT** — solves problems this system doesn't have (statelessness,
  cross-domain APIs) at the cost of ones it would gain: token storage in the
  browser (XSS exposure), expiry/refresh flows, and no clean revocation.
- **Native `bcrypt`** — same algorithm, but its node-gyp build is a known
  Windows failure class; not worth the risk for identical output.

## Amended 2026-07-08

`secure: true` in production assumed an HTTPS deployment. The graded
production mode is plain-HTTP `http://localhost:3000` (single-machine,
same-origin, no reverse proxy) — with `secure: true` the browser silently
drops the cookie and login breaks in exactly that mode. Revised the cookie
option to `secure: 'auto'`: express-session sets the Secure flag only when
the connection is actually TLS, so the graded plain-HTTP prod deployment
keeps its session while a future real-HTTPS deployment would still get a
Secure cookie automatically.
