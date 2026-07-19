# 0030: Waiving a late penalty is an administrator act, and it carries a reason

- Status: Accepted
- Date: 2026-07-19
- Related: ADR-0018 (pending penalties gate deposit resolution), ADR-0019
  (damage charge override is admin-only), ADR-0025 (append-only history)

## Context

A late penalty is created automatically inside the return transaction and is
born `Pending`. Exactly one endpoint moves it out of that state,
`POST /api/penalties/:id/resolve`, with two possible outcomes: `Resolved`
(the shop collects, via a deposit deduction or a separate payment) or
`Waived` (the shop collects nothing).

Those two outcomes were treated identically by the permission model, and that
was the problem. Any staff account could waive a penalty in two clicks. The
row recorded no actor and no justification — `Late_Penalties` had neither a
`resolved_by` nor a reason column — and there is no path back to `Pending`, so
the write-off is final and unattributable. Meanwhile overriding a *damage*
charge already required an administrator (ADR-0019).

So the system was strictly stricter about adjusting a repair estimate than
about cancelling a debt outright. Nobody chose that; it fell out of penalties
having been built as a single Staff-level module before the damage-override
gate existed. The asymmetry is what forced the decision.

## Options considered

- **Gate the whole `/api/penalties` route behind `requireAdmin`:** one line of
  middleware, no per-outcome branching. But collecting a penalty is routine
  counter work that staff must be able to do; this locks them out of the
  common half of the job to control the rare half.
- **Gate only the waiver, in the service, and require a reason (chosen):**
  matches the permission to the act rather than to the endpoint. Costs a
  role check the route layer cannot express, plus three new columns.
- **Add a partial override amount for administrators:** the most flexible —
  an admin could reduce a penalty rather than face all-or-nothing. Rejected:
  `penalty_amount` is a STORED generated column, so an override needs a new
  column threaded into the deposit charge total *and* the dashboard's pending
  predicate, or the refund suggestion silently drifts from the stored
  shortfall. Large blast radius for a case nobody has hit.
- **Record the waiver in a `Penalty_Events` child table (ADR-0025's shape):**
  consistent with maintenance history. Rejected: a penalty has at most one
  terminal decision and no un-waive, which is a nullable column set, not a
  repeating group — the same reason `Deposits` stores its single resolution
  in-row.

## Decision

Waiving requires the `Administrator` role and a non-empty `waive_reason`;
collecting stays open to any authenticated staff member.

- The check lives in `penalties.service.js`, **not** as route middleware,
  because one endpoint serves both outcomes. This mirrors the `charge_override`
  check in `damage.service.js`.
- `Late_Penalties` gains `resolved_by`, `resolved_at` and `waive_reason`.
  Attribution covers **both** outcomes, not just waivers — recording who
  collected was free once the columns existed, and "who decided this?" is the
  same question either way.
- `resolved_by` always comes from the session, never the request body.
- Two CHECK constraints make the invariants the database's problem: a decided
  penalty always names its decider, an undecided one never does; and a reason
  exists if and only if the status is `Waived`.

## Consequences

The one irreversible, uncollectable outcome now needs authority and an
explanation, and the answer to "who wrote this off, and why?" is a column
rather than an archaeology exercise. The seed demonstrates the rule: both
waived rows are attributed to the administrator account.

**Given up:** staff can no longer clear a penalty they judge unfair without
finding an administrator — a real friction cost at a counter with one admin.
Partial waivers remain impossible, so a penalty that is *half* deserved still
has to be collected in full or written off in full; the override option would
have bought that flexibility. `resolve()` grew a `sessionUser` parameter,
rippling through the controller. The `resolved_by` FK had to drop its
`ON UPDATE CASCADE`, because MySQL refuses a referential action on a column a
CHECK constraint reads (errno 3823) — harmless here (`staff_id` is never
updated), and ADR-0031 hit the same wall with `Damage_Assessments.voided_by`,
so it is now a small established pattern rather than a one-off. It remains a
trap for future work: `Damage_Assessments.assessed_by` and
`Maintenance_Events.recorded_by` still carry `ON UPDATE CASCADE`, so adding
any CHECK that reads either column would fail the table build.

## Generalizes to

**Authorize the act, not the endpoint.** When one route serves outcomes with
different consequences — collect vs write off, edit vs publish, retry vs
delete — put the gate where the outcome is known, in the service, and let the
route stay open. Route-level middleware is the right tool only when *every*
operation behind it shares one permission level. Gating the endpoint to
control its most dangerous branch is how you end up denying people the
routine work they were hired to do.

**An irreversible action with no recorded actor and no recorded reason is not
a feature, it is a gap.** The cheap fix is almost always three columns and a
CHECK, not an audit subsystem. Does NOT hold when the record can be decided
more than once, or when corrections must be retained: repeated or revisable
transitions are a repeating group, and belong in a child event table
(ADR-0025) rather than widening the parent row.
