# 0023: Rental lifecycle trimmed to Active/Returned/Overdue

- Status: Accepted
- Date: 2026-07-19

## Context

The Rentals status enum carried five values, but the app can only produce
three: checkout creates a rental as Active, the lazy flip moves Active to
Overdue, and the return flow moves it to Returned. Reserved and Cancelled
had no creating workflow — they existed only as seed rows, in a collapsed
"Other" UI section, and as dead branches in guards. The owner has to defend
this system, and two statuses reachable by no user action are pure
explanation burden ("when does a rental become Reserved?" has no answer).
The summary-overview work (ADR-0021/0022) sharpened the problem: the
settlement partition was defined over "Returned ∪ Cancelled" purely to
cover seed data.

## Options considered

- **Remove them from the enum (chosen):** schema, shared enums, seed, and
  UI all shrink to what the app actually does; the settlement partition
  simplifies to "of Returned".
- **Keep them, hide the UI:** smallest diff, and the values stay ready for
  a future reservations workflow — but the ERD and enum still invite the
  exact defense question this removes.
- **Build the missing workflows:** makes the statuses honest — but a
  reservations/cancellation feature was already deliberated and deferred;
  building it to justify an enum value is backwards.

## Decision

Remove Reserved and Cancelled everywhere: the DB ENUM becomes
`('Active','Returned','Overdue')`; shared enums, the resolvable-rental
guards (deposits service and its client mirrors), the settlement predicates
(`closed` = Returned), seed rows 28–30, the Rentals summary cards, and the
affected tests all follow. Dashboard code still naming 'Cancelled' in
IN-lists/CASEs is left untouched (in-flight work); those branches simply
can never match, and get cleaned up when that work lands.

## Consequences

The status vocabulary now equals the app's actual state machine — nothing
on screen or in the schema needs an apology. The return-flow's "never
checked out → 409" branch becomes unreachable through data (kept as a
fail-closed guard). **Given up:** the deferred reservations workflow now
starts with a schema migration to re-add its status instead of finding one
waiting; historical cancellations are unrepresentable (a mistaken checkout
must be walked back through return/settlement rather than voided); and the
seed lost its two "header-only rental" demo rows.

## Generalizes to

**Schema vocabulary should match the implemented state machine, not the
aspirational one.** Enum values no transition can produce are latent bugs
(untested branches) and audit liabilities; add a state in the release that
adds its workflow. Does NOT hold when the schema is a shared contract other
systems already write to, or when a migration window is genuinely imminent
and coordinated — then reserving the value ahead of the code can be the
cheaper order.
