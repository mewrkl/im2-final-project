# 0022: Settlement state promoted from dashboard label to rentals filter

- Status: Accepted
- Date: 2026-07-19

## Context

"Awaiting settlement" existed only as a derived display label in the
dashboard's SQL — a Returned/Cancelled rental whose deposit was still Held.
The rental status enum (Reserved/Active/Returned/Overdue/Cancelled) says
nothing about money: whether the deposit was resolved, left a shortfall, or
closed clean lives on the Deposit row. The new Rentals summary (ADR-0021)
needed cards for "Unsettled", "Balance owed", and "Completed" — and cards
must open real filterable tables whose counts match.

## Options considered

- **Derived filter over the deposit join (chosen):** a new
  `?settlement=unsettled|balance_owed|completed` query filter on
  `GET /api/rentals`, computed by EXISTS predicates against Deposits; no
  schema change.
- **Real status values:** add Unsettled/Completed to the rentals enum —
  filterable for free, visible to any SQL consumer, but duplicates deposit
  truth into a second column that every money mutation must now keep in sync.
- **Cards without filters:** show the numbers, link nowhere (or to the
  dashboard) — no backend work, but breaks the card=table contract.

## Decision

The derived filter. Three SQL fragments defined once in the rentals db
module partition CLOSED rentals (Returned ∪ Cancelled) exactly: `unsettled`
(deposit still Held), `balance_owed` (resolved with an Outstanding
shortfall), `completed` (neither — including deposit-less cancellations).
The pair Held/Outstanding cannot overlap because the uncovered pair is only
written at resolution (schema CHECK). The same fragments feed the list
WHERE builder, `count()`, and the summary — one definition, three consumers.
`status` and `settlement` are mutually exclusive (400 when combined);
`?status=Returned` survives for old deep-links.

## Consequences

The instructor's Unsettled/Completed cards are real destinations; the
rentals table can now answer "which returns still hold money" without
visiting Deposits. **Given up:** the enum option's visibility to external
SQL readers (the partition exists only where the predicates are applied)
and its indexability — each settlement query pays correlated EXISTS
subqueries, fine at this scale; and the simplicity of one filter family on
the page — pills now write two mutually-exclusive params, which every
future consumer of the rentals list API must know not to combine.

## Generalizes to

**Cross-entity state: derive with shared predicates, don't denormalize a
second status column.** When a facet of entity A is really a fact about
its child B, expose it as a filter computed from B — defined once, reused
by list, count, and any aggregate — rather than mirroring it into A. Does
NOT hold when external consumers must see the state without your query
layer, or when the derivation is too hot to compute per-request — then
denormalize and accept the sync burden.
