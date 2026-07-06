# ADR-0001: Uniform 4-layer backend with central async error handling

- **Status:** Accepted
- **Date:** 2026-07-07 (owner interview)
- **Related:** A1 (stack); pre-architecture review blindspot #3; ADR-0005

## Context

The backend is implemented feature-by-feature, largely by cheaper models.
Per-feature judgment calls ("does this need a service? where does validation
go?") are exactly where drift and bugs creep in. Separately, Express 4 swallows
rejected promises inside route handlers — an unhandled async error hangs the
request instead of reaching error middleware.

## Decision

Every module uses the same four layers, one file per layer, same basename:

| Layer | File | Responsibility |
|---|---|---|
| Route | `routes/X.js` | URL + method + auth guards only |
| Controller | `controllers/X.js` | Parse/validate input, call service, send JSON |
| Service | `services/X.service.js` | Business rules + transactions |
| DB | `db/X.js` | Parameterized SQL functions only (executor as first arg) |

This holds even where the service is a pure pass-through (e.g. categories).
Uniformity is the point: an implementer never decides *where* code goes, only
*what* it does.

Errors: every controller is wrapped in `asyncHandler` (one-liner that routes
promise rejections to `next`); a single central error middleware maps
`AppError.status` → HTTP status with body `{ error: message }` (500 +
generic message for unexpected errors); a `notFound` handler covers unmatched
`/api/*`. Responses never include stack traces or SQL; logs never include
request bodies, gov-ID values, or password hashes.

## Consequences

Pass-through services are accepted boilerplate — the price of a codebase where
all ten modules are structurally identical. `app.js` exports the app without
listening, so supertest can exercise the full stack including error paths.

Rejected alternatives:
- **Hybrid (services only for transactional workflows)** — fewer files, but
  reintroduces a per-module judgment call, defeating the goal.
- **Business logic in controllers (3-layer)** — mixes HTTP concerns with
  domain rules; the checkout transaction would live in the same function that
  parses the request.
- **Per-route try/catch** — repetitive, and one forgotten catch reintroduces
  the hung-request bug.
