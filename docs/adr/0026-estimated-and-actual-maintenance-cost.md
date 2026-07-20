# 0026: Maintenance cost is split into an estimate and an actual

- Status: Accepted
- Date: 2026-07-19
- Related: ADR-0019 (computed damage charge — its scope limit is why this is
  NOT computed), ADR-0024

## Context

`Maintenance_Logs.cost` was a single `DECIMAL(10,2) NOT NULL DEFAULT 0.00`,
offered as a field on the *create* form. Two things were wrong with that.

**It asked the wrong person at the wrong time.** A log is opened when a unit
is booked in — before anyone has looked at it. Nobody knows what a repair will
cost at that moment, least of all the front-desk staffer filing the job; the
number arrives later, from whoever does the work. The field was optional, so
in practice it was left blank and stored `0.00` — indistinguishable from a
genuinely free job.

**It destroyed its own history.** Both `markInProgress` and `markCompleted`
wrote `cost = COALESCE(?, cost)`, so a figure entered at completion silently
overwrote whatever was there. If a job was quoted ₱800 and billed ₱950, the
₱800 was gone with no record it had ever existed.

The obvious-looking fix is to compute it, as ADR-0019 did for
`charge_to_customer`. That does not work here, and the reason is worth
stating: ADR-0019's own scope is *"any billed figure that a written policy
already states as a formula"*, and it explicitly carved `repair_cost` out as
"the shop's internal repair cost… stays a manual staff entry". Maintenance
cost is neither billed to a customer nor covered by a published formula, and
the schema has no anchor to compute from — no labour rate, no parts table, no
vendor rate card. Damage charge has `replacement_cost` and a tier policy;
maintenance has nothing. Any formula would invent a number, and a fake
precise number is worse than an honest blank.

## Options considered

- **Split into `estimated_cost` and `actual_cost` (chosen):** each number gets
  asked for at the moment it is knowable, and both survive.
- **One column, editable only at completion:** fixes the timing, still loses
  the quote, and gives up the estimate-vs-actual comparison entirely.
- **Compute from a new labour/parts rate table:** would make the figure
  derivable — but it means inventing a pricing model the shop does not have,
  and every job that did not match it would need an override anyway.
- **Leave it alone and document it:** cheapest, but the overwrite is a real
  data-loss bug, not a documentation gap.

## Decision

Replace `cost` with two nullable columns:

- `estimated_cost` — what the job is expected to run. NULL means **not yet
  quoted**, which is a real state and deliberately distinct from `0.00`. It is
  optional on the create form (blank is the normal case) and is what the
  damage-spawn path writes from the assessment's `repair_cost` — a repair
  quote at assessment time genuinely *is* an estimate.
- `actual_cost` — what the work cost. NULL until the job completes, and
  **required to complete it**.

Three CHECK constraints, including
`chk_maint_actual_on_complete CHECK (status <> 'Completed' OR actual_cost IS NOT NULL)`.
The service validates first so the user gets a clean 422; the CHECK makes the
rule true of the data regardless of which path wrote it, including the seed
and any manual SQL. It is deterministic, so it is a legal CHECK expression
(cf. the errno 3814 trap documented on `chk_inventory_acquired`).

Advancing a stage never writes money except on completion, so the estimate is
never overwritten by a stage move.

**The maintenance-cost report now sums `actual_cost` over Completed logs only
— reported numbers change, deliberately.** It is a spend report; an open job's
estimate is a forecast, not money out the door. The status filter sits in the
LEFT JOIN's ON clause, not a WHERE, so zero-activity units still appear, and
it makes the date bucket safe to simplify from
`COALESCE(completed_at, started_at, created_at)` to plain `completed_at`.

The completion form pre-fills `actual_cost` with the estimate as a real
**value**, not a placeholder. Most jobs land on their quote, so this is right
most of the time and stays editable when it is not — and the previous
placeholder submitted nothing, which is what silently dropped damage-spawned
repair costs out of the report.

## Consequences

A quote and a bill can now both be true of the same job, the variance between
them is answerable, and "Awaiting quote" is a state the UI can show honestly.
No Completed log can exist without a cost, so a repair can no longer vanish
from the spend report.

**Given up:** the report's numbers moved — anything narrating a pre-existing
total (notably `docs/demo.md`) has to be re-checked against a fresh seed.
Completing a job now demands a figure the staffer may not have to hand,
where before they could click through; `0` is the escape hatch and it is
honest. Two nullable money columns replaced one NOT NULL DEFAULT 0.00, so
every reader must handle NULL. And cost is still a human judgement — this
record makes it *well-timed*, not *derived*.

## Generalizes to

**A number that is only knowable later should be asked for later, and an
estimate and an outcome are two facts, not one column.** When a single field
is written at two different moments by two different people with two different
kinds of knowledge, it is carrying two facts, and the second write is quietly
destroying the first. Split it, and let NULL mean "not known yet" rather than
defaulting to a zero that lies.

**Do not compute a figure with no anchor.** A derived number is only more
truthful than a typed one when the inputs it derives from actually exist and a
stated policy connects them. Absent that, computing manufactures false
precision — and a nullable column admitting "nobody has priced this" is the
more honest schema.

## Amendment (2026-07-20): the estimate is revisable while the log is open

The estimate is quotable only after diagnosis, which happens after the log is
created — so it has to be editable, not write-once. `PATCH /api/maintenance/:id`
sets `estimated_cost` on any open (non-terminal) log; a Completed or Cancelled
log rejects the edit (409), since `actual_cost` is then the operative figure.
The write overwrites in place and records no event: `Maintenance_Events` models
stage transitions (ADR-0025), not field edits, and an estimate is an explicitly
mutable forecast — overwriting it does not recreate the estimate-vs-actual
conflation this record removed. A field-level change log remains the deferred
Tier-3 audit concern.
