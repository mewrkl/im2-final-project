# ADR-0014: The markOverdue/return deadlock — recorded, not yet fixed

- **Status:** Superseded by ADR-0015 — the deferral recorded here was reversed and
  the defect is fixed. Two factual claims below did not survive re-measurement:
  the "~5% of runs" impact figure, and "always as a return that gets a 500" (any
  markOverdue caller can be the victim, deposit resolution and the dashboard
  included). ADR-0015 carries the corrected measurements. The text below is left
  exactly as it was written, as the reasoning believed at the time.
- **Date:** 2026-07-15
- **Related:** ADR-0005 (transactions and checkout locking), ADR-0009 (lazy
  overdue flip)

## Context

`markOverdue` (ADR-0009) is a single autocommit `UPDATE` run on the pool before
every read that displays rental status. `returnRental` (F9) is a transaction
that locks a rental header `FOR UPDATE` on its primary key and then updates
that row's `status`.

The two deadlock. This is reproduced and captured, not reasoned about — from
`SHOW ENGINE INNODB STATUS` during a local full-suite run:

- **TX1** (`markOverdue`): `UPDATE Rentals SET status='Overdue' WHERE
  status='Active' AND actual_return_date IS NULL AND expected_return_date <
  CURDATE()`. It walks `idx_rentals_status` (`db/schema.sql`) to find candidate
  rows, so it **holds** X locks on that secondary index — 31 row locks in the
  captured dump — and then **waits** for the PRIMARY-key row it is about to
  update.
- **TX2** (a return): `UPDATE Rentals SET actual_return_date=NOW(),
  status='Returned' WHERE rental_id=1088`. It starts from the `FOR UPDATE`
  PRIMARY-key lock it already **holds**, and then **waits** for that row's entry
  in `idx_rentals_status`, which its status change must move.

Opposite lock order. `*** WE ROLL BACK TRANSACTION (2)` — InnoDB consistently
picks the return as the victim (it has the smaller undo footprint). The return
surfaces `ER_LOCK_DEADLOCK` (errno 1213), which reaches `errorHandler.js` as a
bare **HTTP 500**.

It is **not test-only**. The suite merely provides the concurrency cheaply: any
return that lands while a dashboard, report, or rental-list request is mid-flip
collides the same way in production. It has also been observed against a plain
`GET /api/rentals` racing a return.

## The finding that drives this record

`returnRental` **already retries**. `RETURN_MAX_ATTEMPTS = 3` and
`RETRYABLE_ERRNOS = {1213, 1205}` predate this record — every attempt is a
fresh `getConnection` → transaction cycle, and a deadlock has always been
retried three times before giving up.

The 500s happen anyway. Instrumenting the retry loop during a failing run
recorded three consecutive losses on the same request:

```
attempt: 1, maxAttempts: 3, errno: 1213
attempt: 2, maxAttempts: 3, errno: 1213
attempt: 3, maxAttempts: 3, errno: 1213   -> exhausted -> 500
```

Passing runs of the same suite log 13–16 recovered deadlocks each. So the
collision is not a rare transient cycle that a replay resolves — it is
**systematic**, recurring for as long as a concurrent `markOverdue` keeps
re-acquiring the same index locks. Retrying does not converge; it just loses a
bounded number of times instead of once.

This matters because retry is the obvious fix, and it is already in place and
already failing. Raising `RETURN_MAX_ATTEMPTS` would lower the failure rate
without changing the mechanism, and would make every unlucky return pay more
round trips before failing anyway.

## Decision

**Record the defect; do not fix it in this pass.** The rental-status index and
both statements are left exactly as they are.

Measured impact: roughly 5% of full server-suite runs fail on this, always as a
return that gets a 500 (the failure typically surfaces in `damage.test.js`,
whose fixtures return a rental). In production the exposure is a return landing
concurrently with a status-displaying read.

## Consequences

**What was given up.** A working return under concurrency. The known-good fix
was scoped out of this pass, so the ~5% suite flake and the production 500 both
remain, and anyone who meets either will rediscover them — which is exactly why
this record exists, with the evidence attached, rather than leaving a
mysterious intermittent failure for a future reader to re-derive from scratch.

**The intended repair, when it is picked up.** Make both statements take their
locks in the same order — PRIMARY first. `markOverdue` selects its candidate
`rental_id`s first, then updates by primary key, keeping its existing
`status`/date predicate on the UPDATE so the flip stays idempotent and
correctly guarded:

```sql
SELECT rental_id FROM Rentals
 WHERE status = 'Active' AND actual_return_date IS NULL
   AND expected_return_date < CURDATE();

UPDATE Rentals SET status = 'Overdue'
 WHERE rental_id IN (...)          -- drives the PRIMARY key first
   AND status = 'Active' AND actual_return_date IS NULL
   AND expected_return_date < CURDATE();
```

Both sides then lock PRIMARY before touching `idx_rentals_status`, and the
cycle cannot form. The cost is that ADR-0009's deliberately one-line, set-based
flip becomes two statements with a benign gap between them — benign because the
UPDATE re-checks the same predicate, so a row that stopped being Active in
between is simply not flipped.

**Why that repair was not just done here.** It rewrites the ADR-0009 flip, which
is on the read path of nearly every page, so it deserves its own change with its
own verification rather than being appended to an unrelated batch. The decision
to defer is the owner's, taken with the evidence above in hand.

## Rejected alternatives

- **Raise `RETURN_MAX_ATTEMPTS`.** Purely probabilistic. The instrumentation
  above shows three consecutive losses already happen; a higher ceiling reduces
  the rate without removing the cause, and makes the eventual failure slower.
- **Drop `idx_rentals_status`.** Removes the deadlock by removing one side of
  the lock-order conflict, but that index is what makes the flip cheap on the
  read path — trading a rare 500 for a table scan on every page load is a bad
  bargain.
- **Serialize the flip behind a lock.** Correct, but converts a concurrency bug
  into a throughput bottleneck on the hottest path in the app.
