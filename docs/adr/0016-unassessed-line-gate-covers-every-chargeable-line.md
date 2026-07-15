# ADR-0016: The unassessed-line gate covers every chargeable line, not just Lost

- **Status:** Accepted
- **Date:** 2026-07-15
- **Related:** ADR-0007 (frozen financial snapshots), ADR-0012 (customer liability beyond the deposit)

## Context

Two rules shipped together and left a gap between them:

- Resolving a deposit is refused while any **Lost** line has no damage assessment.
  A lost unit is gone for good, so what it cost is not optional.
- Recording damage is refused once the deposit leaves `Held` — a charge recorded
  after settlement could not have been deducted from it.

A line returned **Damaged** fell between the two. Nothing stopped staff settling
the deposit first, and once they had, the second rule refused the assessment
permanently. The charge was not merely missed; it became **unrecordable**, with no
path to put it on file afterwards. That is the same trap the Lost gate exists to
close, one branch over.

The seed was checked before changing anything: all four chargeable lines already
carry assessments, so no existing deposit becomes unresolvable.

## Options considered

- **Leave it.** A Damaged line is often trivial — a scuff nobody intends to charge
  for — and forcing an assessment for it is friction at a counter with a customer
  waiting. Costs nothing to keep.
- **Warn in the UI, let staff proceed.** Names the unassessed lines at the moment
  of settling without blocking anyone. No server change, no risk to the graded
  schema.
- **Widen the gate to `IN ('Damaged','Lost')`.** Makes the two existing rules meet:
  every line that *can* be charged must say what it cost before the deposit closes.

## Decision

Widen it. `listUnassessedChargeableLines` covers `Damaged` and `Lost`, and the 422
names each serial with its condition. The complement is exact: damage.service.js
accepts an assessment on any returned line that is not `Good`, which is precisely
the set the gate blocks on — so a deposit can never become permanently unresolvable
by this rule.

## Consequences

A charge can no longer be silently destroyed by settling in the wrong order, and
the error tells staff exactly which units are in the way rather than failing
vaguely.

**What was given up.** Settling at the counter while a repair is still unpriced.
That is the real cost, and it is deliberate: the two deferrals are not symmetric.
Deferring the **deposit** is safe — it stays `Held` and can be resolved next week
when the repair quote arrives. Deferring the **damage** is not — it becomes
unrecordable the moment the deposit closes. So the rule forces the safe deferral
and forbids the unsafe one. The warn-only option was rejected for the same reason:
a warning is the only thing standing between a rushed staffer and a permanently
destroyed record, and the outcome is unrecoverable.

A zero-charge assessment (`charge_to_customer = 0.00`) is the honest way to record
"inspected, nothing owed" — which the gate accepts, so the trivial-scuff case stays
one short form rather than a blocked screen.

## Rejected alternatives

- **Leave it.** Rejected once the failure was traced end to end: it is not a missed
  charge, it is an unrecordable one, and nothing in the UI hinted at the ordering.
- **Warn but allow.** Rejected because the consequence is permanent and the warning
  fires exactly when staff are most rushed.
