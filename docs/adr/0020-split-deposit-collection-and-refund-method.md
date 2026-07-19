# ADR-0020: Split `Deposits.method` into collection and refund column pairs

- **Status:** Accepted
- **Date:** 2026-07-19
- **Related:** ADR-0004 (hand-rolled validation, shared enums), ADR-0007 (frozen
  financial snapshots), ADR-0012 (customer liability beyond the deposit),
  PRD decisions register D7 / applied schema delta #5 (this ADR amends #5)

## Context

`Deposits.method` was a single `ENUM('Cash','GCash')` column asked to carry two
different facts at two different times. `checkout` wrote it once, at deposit
collection, to mean "how the customer paid the deposit in." `resolve()`
(`server/src/db/deposits.js`) then overwrote the same column at settlement to
mean "how the shop paid the deposit back out" — a second, unrelated event
reusing the first event's column.

`reference_no` is paired with `method` in every other sense (it is the
payment reference for whichever event `method` describes), but it was only
ever written once, at checkout. Once `resolve()` overwrote `method`, the two
columns went out of sync in one of two ways:

- **Mismatch.** A GCash collection resolved with a Cash refund left the row
  reading `method = 'Cash'` beside a `reference_no` that was actually a GCash
  transaction number from checkout — the pair now describes two different
  payment events under one label.
- **Orphaning.** A Forfeited resolution writes `method = NULL`
  (`deposits.service.js` — nothing is paid out, so no method), which erased
  the collection method entirely. The checkout fact "this deposit came in via
  GCash, reference XYZ" was gone the moment the deposit was forfeited, even
  though the money genuinely did come in that way.

Both symptoms trace to the same root cause: one column, two independent
events.

## Decision

Split `Deposits.method` into two column pairs, one per event:

```
BEFORE                        AFTER
  method         (in + out) →   collection_method    (in only)   — renamed
  reference_no   (in)       →   reference_no         (in only)   — unchanged
                                refund_method        (out only)  — new
                                refund_reference_no  (out only)  — new
```

- `checkout` (`db/deposits.js`'s `create()`) writes only
  `collection_method`/`reference_no`, exactly as before under the old name.
- `resolve()` writes only `refund_method`/`refund_reference_no` and never
  names `collection_method`/`reference_no` in its `UPDATE` — whatever
  checkout wrote for the collection side is now structurally untouchable by
  resolution, not just untouched by convention.
- `refund_method`/`refund_reference_no` stay `NULL` while `Held`, and stay
  `NULL` on a `Forfeited` resolution — nothing is paid out, so a supplied
  `refund_method` or `refund_reference_no` on a Forfeited request is a 422
  stray field (the same shape `deposits.service.js` already uses for a
  penalty's stray `resolution_method` and for `settle-balance`'s stray
  `balance_method` on a write-off).
- `refund_reference_no` follows the same rule the three other money-in
  events already use (`shared/validate.js`'s `referenceNo()`): required when
  `refund_method = 'GCash'`, optional for `'Cash'`.
- No `CHECK` constraint was added for either pair — deliberately out of
  scope, matching the sibling `balance_method`/`balance_reference_no`
  columns, whose pairing rule also lives in the service layer, not the DB.
- `POST /api/deposits/:id/resolve` changes its accepted field from `method`
  to `refund_method` (plus the new optional `refund_reference_no`). The
  checkout-side API fields (`deposit_method`, `reference_no` on
  `POST /api/rentals`) are unchanged.

Seed data was migrated by what each row actually represented: a `Held` row's
`method` was always the collection fact (never overwritten) and becomes
`collection_method`; a resolved row's `method` had been overwritten to
describe the refund and becomes `refund_method`, each backfilled with a
plausible `collection_method` (`GCash` where an existing `reference_no`
forced it, `Cash` otherwise); a `Forfeited` row's `collection_method` keeps
its real value and its `refund_method`/`refund_reference_no` are `NULL` —
which also fixes a standing seed inconsistency where a Forfeited row had
claimed a refund method the application code always wrote `NULL` for.

## Consequences

A deposit's collection and refund are now two independently-readable facts.
The regression this exists to prevent — resolving a deposit silently
mutating or erasing the collection method/reference recorded at checkout —
is no longer possible by construction, not just by discipline in
`resolve()`'s `UPDATE` list. Every display site that shows a resolved deposit
now shows both legs labeled distinctly ("Collected via" / "Refunded via")
instead of one ambiguous "Method" field.

**What was given up.** Two more nullable columns on `Deposits` (4 method/
reference columns instead of 2), and every read site (list/getById/
rentals.getDeposit) and every display component
(`DepositResolveBody.jsx`, `RentalDetail.jsx`, `Receipt.jsx`) had to be
touched to surface both legs — this is not a schema-only change. The API
contract for `resolve` also changed (`method` → `refund_method`), which is a
breaking change for any existing client of that endpoint; there is exactly
one client in this codebase and it was updated in the same change.

## Rejected alternatives

- **Keep one `method` column, add a second `is_refund_method` flag or a
  history table.** Rejected — a flag still can't represent "both a
  collection method and a refund method exist for the same row at the same
  time" (the common case for any resolved deposit), and a history table is
  disproportionate for two facts with no need for more than the latest
  value of each.
- **Leave `method` as the collection fact and store the refund method in
  `notes`.** Rejected — `notes` is free text; a refund method needs to be
  queryable (filtering, reporting) and validated against the same enum as
  every other payment method in the schema, which free text cannot give.
- **Do nothing; document the overwrite as intended behavior.** Rejected —
  the orphaning on `Forfeited` is not merely surprising, it is a genuine data
  loss: the fact "this deposit was collected via GCash" is gone from the row
  forever once forfeited, with no field anywhere else to recover it from.

## Generalizes to

Any column asked to describe two different events in a row's lifecycle
(collected vs. refunded, requested vs. approved, submitted vs. reviewed) is
a signal to split it into one pair per event rather than reuse a single
column and overwrite it — the moment a later step's write can erase an
earlier step's fact, the column was never one fact to begin with.
