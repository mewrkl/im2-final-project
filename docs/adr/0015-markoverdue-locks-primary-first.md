# ADR-0015: markOverdue takes its locks primary-key first

- **Status:** Accepted — supersedes ADR-0014's deferral; the code change lands with this record.
- **Date:** 2026-07-15
- **Supersedes:** ADR-0014 (the markOverdue/return deadlock, recorded and deferred)
- **Related:** ADR-0005 (transactions and checkout locking), ADR-0009 (lazy overdue flip)

## Context

ADR-0014 recorded the deadlock between `markOverdue` and a concurrent return,
attached the `SHOW ENGINE INNODB STATUS` evidence, specified the repair, and
deliberately deferred it. That deferral is reversed here. Two measurements taken
while working nearby changed the picture, and both make the defect worse than the
record states:

- **The rate is far higher than recorded.** ADR-0014 measures "roughly 5% of
  full server-suite runs". Re-measured on the current suite: **4 red runs in 11**
  (~36%). After the change below: **0 red in 14**.
- **The victim is not always a return.** ADR-0014 states the failure surfaces
  "always as a return that gets a 500". It does not. `markOverdue` runs on the
  pool inside `deposits.service.js`'s resolve path, and a captured failing run
  logged `POST /api/deposits/1/resolve 500` alongside `POST /api/rentals/2052/return 500`.
  Any of the nine callers can be the victim — the rentals list, the overdue queue,
  rental detail, customer history, unit history, the dashboard, reports, and
  deposit resolution. The production exposure is nearly every read path, not just
  returns.

The mechanism is exactly as ADR-0014 describes: the one-statement flip is driven
by `idx_rentals_status`, so it holds index locks and then waits for the PRIMARY
rows it updates, while a return holds its PRIMARY row (`SELECT ... FOR UPDATE`)
and then waits to maintain that same index. Opposite order, cycle, errno 1213,
and `errorHandler.js` turns it into a bare HTTP 500.

## Options considered

- **Keep deferring (ADR-0014's choice).** Keeps ADR-0009's flip a single
  set-based statement, and keeps this change off an unrelated batch. Defensible
  when the rate really is ~5% and only returns are hit; both premises turned out
  to be wrong.
- **Raise `RETURN_MAX_ATTEMPTS`.** One-character change. But the retry is already
  in place and already losing three times in a row — the collision recurs for as
  long as a concurrent flip runs, so this lowers the odds without touching the
  cause, and makes an unlucky return pay more round trips before failing anyway.
- **Drop `idx_rentals_status`.** Removes one side of the conflict outright. But
  that index is what keeps the flip cheap on the read path it runs on.
- **Serialize the flip behind a lock.** Correct, and simple to reason about. Turns
  a concurrency bug into a throughput bottleneck on the hottest path in the app.
- **Select the candidates first, then update them by primary key.** Both sides then
  take PRIMARY before the index and the cycle cannot form.

## Decision

Select the candidate `rental_id`s, then update by primary key, keeping the same
`status`/date predicate on the UPDATE so the flip stays idempotent and guarded.
`EXPLAIN` confirms the plan actually changed — the one-statement form reports
`key: idx_rentals_status`, the new form reports `key: PRIMARY`, and it still
reports `key: PRIMARY` when every row in the table is in the `IN` list, so the
plan does not degrade back under load.

## Consequences

Returns, the dashboard, and every other read path stop 500-ing under concurrency.
The suite stops failing ~1 run in 3, which also means a red run is now a real
signal instead of noise to be re-run away.

**What was given up.** ADR-0009's deliberately one-line, set-based flip is now two
statements with a gap between them, and every read path that displays rental status
pays a second round trip. The gap is benign — the UPDATE re-checks the full
predicate, so a row that stopped being Active in between is simply not flipped —
but "one idempotent statement" was a genuinely nice property of ADR-0009 and it is
gone. The SELECT must stay a plain non-locking read: making it `FOR UPDATE` would
reintroduce the index-then-PRIMARY order this exists to remove.

**What this does not fix.** `errorHandler.js` still maps any unexpected errno to a
bare 500 with no server-side detail logged. That is correct for not leaking SQL,
but it is why this defect needed a temporary diagnostic to identify at all.

## Rejected alternatives

Recorded in full under Options above. ADR-0014's own rejected-alternatives list —
raising the retry ceiling, dropping the index, serializing the flip — is carried
forward unchanged; this record adds only the measurement that overturned its
conclusion, not new reasoning against those three.
