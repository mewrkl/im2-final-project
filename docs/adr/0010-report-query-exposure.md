# ADR-0010: Report queries — canonical .sql scripts + parameterized twins in the API

- **Status:** Accepted
- **Date:** 2026-07-07
- **Related:** PRD §5.12, §6 (report criteria); the project rule that the 5
  report queries live in /db/queries/; ADR-0005 (parameterization rule)

## Context

The five report queries are graded artifacts in `/db/queries/*.sql`, written
to be run standalone by the grader: they take their date range via
`SET @start_date … / @end_date …` session variables, and three of the five
(equipment-utilization, maintenance-cost, penalty-collection) contain **two**
SELECTs (per-unit and per-category / detail and rollup). The API must serve
the same reports. Executing the files as-is from Node is fragile: session
variables are per-connection (meaningless across a pool) and multi-statement
execution requires `multipleStatements: true`, which stays off for safety.

## Decision

**Deliberate, documented duplication:**

- `/db/queries/*.sql` remain the **canonical, grader-runnable scripts** —
  `@var` form, unchanged.
- `server/src/db/reports.js` **re-encodes each query with `?` placeholders**,
  per the project's parameterization rule. The three two-SELECT reports run as
  **two separately awaited queries**, returned as named halves
  (`{ perUnit, perCategory }`, `{ detail, rollup }`) — no `multipleStatements`,
  no result-array unpacking.
- Implementation note: in the per-unit reports the date `?`s sit *inside* a
  LEFT JOIN subquery (so zero-activity units still appear) — placeholders bind
  in statement order.
- **[Assumption]** The drift risk of two copies is accepted and controlled:
  verification diffs the API output against the canonical scripts on seed data
  whenever either side changes, and each file's header comment names its twin.

## Consequences

App SQL follows the same `?` rule as everything else; the grader's artifacts
stay untouched and runnable in isolation; the two-query pattern is mechanical
for an implementer to follow. The cost is a disciplined sync between five
query pairs — small, explicit, and checked.

Rejected alternatives:
- **Runtime-loading the .sql files** — needs `multipleStatements: true` plus
  per-connection session variables, or string substitution into SQL text —
  which is exactly the injection-shaped pattern the parameterization rule
  forbids.
- **Rewriting the .sql files to `?` form** — they would no longer run
  standalone in a MySQL client, degrading the graded artifact.
