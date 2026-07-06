# ADR-0005: Dedicated-connection transactions + SELECT … FOR UPDATE checkout locking

- **Status:** Accepted
- **Date:** 2026-07-07
- **Related:** D6, D7, D8; PRD §5.4 (single transaction), §6 business-logic
  criteria; pre-architecture review blindspots #2 and #4; ADR-0001

## Context

Preventing double-booking of serialized units is the system's reason to exist,
yet the naive implementation still allows it: two staff sessions both read a
unit as `Available`, and both check it out. The availability check and the
flip to `Rented Out` must be atomic. Separately, mysql2 has a well-known trap:
`pool.query()` called inside a "transaction" silently runs on a *different*
pooled connection — outside the transaction — so the transaction becomes an
illusion.

## Decision

- **Transaction pattern (always):** `pool.getConnection()` →
  `beginTransaction()` → all statements on that connection →
  `commit()` / `rollback()` in catch → `release()` in `finally`.
- **Executor-first convention:** every function in `db/` takes its executor as
  the first parameter — `insertRental(conn, …)`, `listCustomers(pool, …)`.
  Autocommit reads pass the pool; transactional work passes the dedicated
  connection. A transactional statement therefore *cannot* accidentally run on
  the pool: the trap is structurally unreachable, not just discouraged.
- **Checkout** (one transaction): `SELECT … FOR UPDATE` the requested
  Inventory rows → verify every unit is `Available` and the customer has
  `is_active = 1` (else `AppError` 409/422 → rollback) → `INSERT Rentals` →
  `INSERT Rental_Items` (rate + condition snapshots, D8 line_subtotal) →
  update `total_amount` → `INSERT Deposits` (D7 sum, staff-overridable) →
  `UPDATE Inventory SET availability = 'Rented Out'` → commit. Concurrent
  checkouts of the same unit serialize on the row locks; the loser sees
  `Rented Out` and is rejected.
- **Return** (D6, one transaction) and the maintenance availability flips use
  the same pattern.
- **[Assumption]** InnoDB's default REPEATABLE READ isolation is sufficient —
  the explicit `FOR UPDATE` row locks provide all the serialization these
  workflows need; no isolation-level tuning.

## Consequences

Double-booking is impossible even with concurrent staff — demonstrable in the
viva with two parallel checkout requests. The executor-first signature is a
convention every db function must follow, which is exactly the kind of
mechanical rule cheap implementers follow reliably.

Rejected alternatives:
- **`pool.query` inside transactions** — the silent-escape trap; forbidden by
  construction.
- **Optimistic conditional update** (`UPDATE Inventory … WHERE
  availability='Available'`, check affected rows) — viable for the flip alone,
  but it doesn't atomically protect the multi-statement read-compute-write of
  lines, totals, and deposit around it; FOR UPDATE covers both.
