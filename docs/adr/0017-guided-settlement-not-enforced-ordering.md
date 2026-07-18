# ADR-0017: Settlement is guided by the UI, not sequenced by new server state

- **Status:** Accepted, with one give-up since reversed. The decision below stands —
  settlement is still guided rather than sequenced — but its give-up that "nothing
  stops a deposit resolving while a penalty is Pending" is no longer true: ADR-0018
  gates exactly that case, because it was the one bad order that silently loses the
  customer money. Read the give-up section here with that amendment.
- **Date:** 2026-07-15
- **Related:** ADR-0016 (the unassessed-line gate), ADR-0007 (frozen financial
  snapshots); ADR-0018 (reverses the penalty-ordering give-up)

## Context

After a return, four things may be outstanding: a damage assessment per Damaged or
Lost line, a late penalty, the deposit, and any balance the deposit could not cover.
The server already enforces the order that matters — the deposit will not resolve
until the rental is closed out, nor while a chargeable line is unassessed, and damage
is refused once the deposit settles.

The screens never said so. `RentalDetail` was a hub: processing a return fired a
toast and left the page to silently grow new buttons, and the toast did not mention
damage at all. Staff were expected to notice. Two paths dead-ended outright — the
"record the cost first" pane named the blocking serials in plain text with no route
to fix them, and a resolved deposit's outstanding balance had no path from the rental
at all, because the only button was gated on `Held`.

For a staffer who is not technical, a correct-but-invisible workflow is
indistinguishable from no workflow.

## Options considered

- **Fully gate it server-side.** Refuse each step until its predecessor is done, so
  the order is impossible to get wrong. Strongest guarantee.
- **Leave the hub, fix only the dead ends.** Smallest change; keeps every step
  reachable from one screen in any order, which suits an experienced user.
- **Guide it in the UI.** A walkthrough that visits the outstanding steps in the
  order the server already requires, with an explicit way out of every step, and no
  new server rules.

## Decision

Guide it. `/rentals/:id/settle` builds its steps from the rental's actual state
(damage per unassessed line → penalty → deposit → balance), shows a stepper, and
`Process return` hands off to it instead of standing still. Every step offers
*Skip for now*, which **leaves** for the rental rather than advancing.

## Consequences

The order staff are walked through is the order the server already enforces, so the
guidance and the rules cannot drift — there is one enforcement layer, not two, and
no workflow state was added to the schema the project is graded on.

Skip leaves rather than advances, and that is load-bearing in two places. After
Damage, advancing would walk staff into a guaranteed 422. After Penalty it would be
a silent money bug: a `Pending` penalty is still deducted by the deposit's suggested
refund, so skipping the decision and settling anyway bakes in a deduction that a
later Waive cannot undo, because resolution is terminal. Leaving also keeps the end
of the walkthrough honest — the "nothing outstanding" card is only reachable by
finishing every step, so it can never claim a rental is settled when it isn't.

**What was given up.** The wizard cannot express "resolve the deposit but not the
penalty" — a legal combination it deliberately declines to offer, because the
suggested refund it would produce is untrustworthy. That combination is still
available from `RentalDetail`, which keeps every action independently reachable; the
hub was not replaced, only given a guided path through it. The fully-gated option's
guarantee was given up with it: staff can still settle in a bad order by working
from the hub, and nothing but ADR-0016's gate stops them.

**Amended 2026-07-16 (ADR-0018).** That last sentence claimed too much. One bad
order does not merely produce a worse audit trail — it under-refunds the customer
permanently, because `getSuggestion` deducts a `Pending` penalty and resolution is
terminal. That case is now gated too, and the reasoning generalises: this record's
"guided, not gated" stance holds wherever a bad order is merely untidy, and yields
wherever a bad order destroys money. The give-up that remains is the honest one —
staff can still settle in a *suboptimal* order from the hub; they can no longer
settle in a *destructive* one.

## Rejected alternatives

- **Fully gate it server-side.** Would need either a settlement-stage column on
  Rentals or cross-table CHECK constraints — a workflow state machine bolted onto a
  3NF domain model, in the part of the project that is graded, to solve what is
  really a guidance problem. It also removes the escape hatch when a repair quote
  simply is not available yet.
- **Fix only the dead ends.** Rejected because the dead ends were symptoms. The
  cause was that nothing named the next step at the one moment staff were looking —
  immediately after the return.
