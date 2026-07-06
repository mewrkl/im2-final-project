# ADR-0004: Hand-rolled validation helpers + a single shared enums module

- **Status:** Accepted
- **Date:** 2026-07-07 (owner interview)
- **Related:** A1; PRD §6 (enumerated fields constrained); pre-architecture
  review blindspot #11 (ENUM drift); ADR-0001

## Context

Input must be validated server-side before it reaches SQL; the database's
ENUM/CHECK/FK constraints are the last line of defense, not the first. The
same enumerations (rental status, availability, deposit status, …) exist in
three places — MySQL ENUMs, server validation, UI dropdowns — and if defined
three times they *will* disagree by mid-project. Finally, the teacher must be
able to walk through every line of validation logic in a viva.

## Decision

- **`shared/validate.js`** — a small module of hand-written helpers
  (`required`, `string(max)`, `int`, `positiveInt`, `decimal`, `date`
  (YYYY-MM-DD), `enumOf(values)`, `boolean`), each throwing
  `AppError(400, message)` into the central error path. No validation library.
- **`shared/enums.js`** — one exported array per DB ENUM, values
  **byte-identical** to `schema.sql` (mind `'Rented Out'`, `'Full Refund'`,
  `'Deposit Deduction'`, `'In Progress'`, `'Total Loss'`). This module is the
  single runtime source: `validate.enumOf` reads it, and **`GET /api/enums`**
  serves it to the client so UI dropdowns are populated from the same values.
- **[Assumption]** These ~8 helpers cover every v1 input; the few structural
  checks (e.g. "checkout needs a non-empty array of inventory IDs") are done
  inline in controllers with the same `AppError` pattern rather than by
  growing a validation framework.

## Consequences

Zero dependencies; every rejection message is traceable to a line of project
code; enum drift between DB, server, and UI is structurally impossible at
runtime (the DB ENUM definitions themselves are mirrored by one module,
verified against the schema during testing).

Rejected alternatives:
- **express-validator** — battle-tested, but a dependency whose declarative
  chains are one more DSL to get subtly wrong, and whose internals can't be
  walked through in a viva.
- **zod** — schema objects shareable client+server, but the heaviest option,
  furthest from the course material, and redundant with the DB's own
  constraint layer for a system this size.
