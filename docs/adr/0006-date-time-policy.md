# ADR-0006: Date/time policy — strings end-to-end, day math in SQL

- **Status:** Accepted
- **Date:** 2026-07-07
- **Related:** D8, A6 (minimum 1 billing day); pre-architecture review
  blindspot #5

## Context

JS `Date`, MySQL DATETIME, and Philippine local time interact badly: mysql2
converts DATETIME columns to JS `Date` objects in the server's timezone by
default, and JS millisecond arithmetic invites off-by-one day counts around
midnight and DST-like edge cases. The schema also deliberately mixes
granularity: `expected_return_date` is a DATE (an agreed calendar day) while
`rental_date` / `actual_return_date` are DATETIMEs (instants).

## Decision

- Pool configured with **`dateStrings: true`** — dates cross every layer as
  strings (`YYYY-MM-DD`, `YYYY-MM-DD HH:MM:SS`), end-to-end, including JSON
  responses. No `Date` objects in application code.
- **All day arithmetic happens in SQL**, never in JS:
  - Billing days (D8/A6): `GREATEST(DATEDIFF(expected_return_date,
    DATE(rental_date)), 1)` — expected duration, minimum 1 day, computed at
    checkout.
  - Days overdue: `DATEDIFF(DATE(actual_return_date), expected_return_date)`
    at return time; the lazy overdue flip compares against `CURDATE()`
    (ADR-0009).
- The DATE-vs-DATETIME mix is **kept deliberately**: an agreed return date is
  a calendar day, not an instant. The existing CHECK constraints
  (`expected >= DATE(rental_date)`, `actual >= rental_date`) guard the
  invariants across the granularity difference.
- **[Assumption]** The Express server and MySQL run on the same machine in
  Philippine local time; no timezone conversion layer is built. This matches
  the single-location, locally deployed scope in the PRD.

## Consequences

Date behavior is boring, deterministic, and testable with plain string
equality. The one discipline required: any new day-count logic must be written
as SQL, and comparisons must respect which columns are DATEs vs DATETIMEs.

Rejected alternatives:
- **JS date math** — timezone and boundary hazards for zero benefit when SQL
  has `DATEDIFF`.
- **Uniform DATETIME everywhere** — loses the calendar-day semantics of the
  agreed return date and invents meaningless midnight timestamps.
