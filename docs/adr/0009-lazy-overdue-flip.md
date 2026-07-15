# ADR-0009: Overdue status — lazy flip on read, no scheduler

- **Status:** Accepted. The decision below stands; the SQL quoted in it does
  not. ADR-0015 replaced the single statement with a select-then-update-by-
  primary-key pair to fix a lock-order deadlock — flip-on-read, on the pool,
  Active→Overdue only, is all unchanged. Read the statement shape there, not
  here.
- **Date:** 2026-07-07 (owner interview)
- **Related:** D5 (Overdue = while-out state), A2 (Reserved/Cancelled inert);
  ADR-0006; ADR-0015 (the statement shape, revised)

## Context

D5 defines `Overdue` as a while-out state: still out past
`expected_return_date`, flipped by the system, and always ending in `Returned`
on return. The PRD leaves the flip mechanism open ("on read/daily check").
Candidates: a scheduled job, flipping at read time, or never storing the state
at all.

## Decision

**Flip on read.** `db/rentals.js` exports one function:

```sql
UPDATE Rentals
SET    status = 'Overdue'
WHERE  status = 'Active'
  AND  actual_return_date IS NULL
  AND  expected_return_date < CURDATE();
```

The three rental-read services (list, detail, overdue view) and the
rental-history report call `markOverdue(pool)` immediately before their
SELECT. It runs on the pool (autocommit), never inside another transaction. It
only ever moves `Active → Overdue`, so the inert `Reserved`/`Cancelled` values
(A2) are untouched, and a returned rental can never regress.

**[Assumption]** A GET endpoint that first performs this UPDATE is acceptable:
the write is an idempotent, monotonic correction of a time-derived fact — not
a user-initiated mutation — and this ADR documents that deliberately
unconventional choice.

## Consequences

Zero scheduler infrastructure — nothing to crash, misfire, or explain beyond
one WHERE clause. The stored status can be stale *between* reads, which is
harmless: every consumer that displays or filters by status flips first, so
the state is correct at every observation point. If a future release needs
push-based alerts (out of scope per Non-Goals), a scheduled job can be added
without changing this function.

Rejected alternatives:
- **Daily cron/setInterval job** — status correct even when nobody looks, but
  adds a moving part and still needs the on-read flip for correctness between
  runs (a rental due yesterday is overdue at 9 a.m. regardless of when the job
  fires).
- **Flip at return time** — contradicts D5: a late rental would never pass
  through the Overdue state while out, and the Overdue follow-up view (§5.4)
  would have nothing to show.
- **Derived-only (never stored)** — cleanest data-theoretically, but
  contradicts the schema's stored enum and the acceptance criterion that the
  *system flips* the rental.
