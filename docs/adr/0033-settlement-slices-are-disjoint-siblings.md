# 0033: Settlement slices are disjoint siblings again

- Status: Accepted
- Date: 2026-07-20
- Supersedes: 0029 (its superset predicate is reversed)
- Amends: 0032 (Balance owed stops presenting as a nested subset)

## Context

ADR-0029 made `unsettled` a superset — `Returned AND (deposit Held OR
balance Outstanding)` — so that `balance_owed` nested inside it as an
escalation. Its stated reason was specific and situational: the Rentals
page restructure had **demoted Balance owed from a co-equal card to a
secondary line on the Unsettled card**, and under disjoint semantics those
escalated rentals would then have appeared in no card's headline count, so
the card row would stop summing to all rentals.

That premise no longer holds. The 2026-07-19 revert deleted the entire
summary/card layer, and Balance owed is now a first-class section on the
Rentals All tab with its own bar and its own count. Nothing is demoted, so
nothing needs a superset to be counted in.

What the superset still did was double-count in public: one screen showed
the same rental under **Unsettled** and again under **Balance owed**, with
prose ("a subset of the bar above") apologising for it. Separately, the
Dashboard's "Needs attention" badge showed a total with no way to reach the
rows behind it, and the union it counts (Overdue + Penalty pending +
Balance owed) is not expressible as a Rentals filter — `status` and
`settlement` are AND-ed and mutually exclusive by validation.

## Options considered

- **Disjoint siblings (chosen):** `unsettled` means the deposit is still
  Held, nothing more. `balance_owed` is what it says. Both are safe to sum,
  and the five sections partition the page.
- **Keep the superset, drop the Balance owed section:** restores 0029's
  world, but removes the only place "which balances did we write off?" is
  answerable — the objection that saved the section in ADR-0032.
- **Keep the superset, hide the duplication with styling:** indentation
  instead of a fix. The counts still lie to anyone who adds them.

## Decision

`SETTLEMENT_CONDITIONS.unsettled` drops its `OR OUTSTANDING` branch, making
`unsettled`, `balance_owed`, and `completed` disjoint;
Active + Overdue + unsettled + balance_owed + completed now partitions all
rentals with every slice summable.

A fourth value, `penalty_pending`, is added for the Dashboard breakdown to
link into. It is deliberately **a subset of `unsettled`** (Held deposit
behind an undecided penalty, per ADR-0018) and therefore **has no filter
pill** — a pill would place a slice beside its own subset and re-create the
double-count this record removes. It is reachable only by deep link.

The three "Needs attention" predicates move to `db/rentalPredicates.js` and
are imported by both `db/dashboard.js` and `db/rentals.js`. This is the
structural half of the decision: the dashboard now publishes a per-class
breakdown whose counts are rendered as links into the matching filter, so a
count and the list it opens **must** come from one string or they will
eventually disagree.

## Consequences

The Unsettled bar's count drops (it no longer absorbs escalated rentals) and
the Rentals sections can be summed again. "Unsettled" recovers its literal
reading — deposit still Held — which the older docs and the demo script
already assumed, so that drift closes for free. The dashboard's badge is now
reachable: three links, each landing on a list of exactly the size clicked,
enforced by a test that counts both sides through the real endpoints.

**Given up:** the escalation relationship is no longer visible in the filter
structure — `balance_owed` no longer *looks* like a worse `unsettled`. The
per-row settlement badge is now the only surface expressing it, which is why
`SETTLEMENT_STATE_COLUMN` still tests Outstanding before Held. Also given up:
one more `?settlement=` value that is not a partition member, so the enum can
no longer be summed blindly — documented at its definition.

Disjointness rests on the app-enforced invariant that a Held deposit has a
NULL `uncovered_status`; the CHECK that would enforce it in schema
(`status <> 'Held' OR uncovered_status IS NULL`) remains noted-but-not-added,
carried over from 0029.

## Generalizes to

**A structural decision outlives the layout that motivated it — re-check
the premise, not just the rule.** ADR-0029 was correct when written; it
became wrong the moment the card layout it compensated for was deleted, and
it survived a further eight months of edits because the predicate was
correct-looking in isolation. When a record's Context names a specific
screen, treat that screen's removal as a trigger to revisit the record.

Corollary: **when one surface displays a count and another lists the rows
behind it, the predicate must be shared, not duplicated.** Two correct
copies are one edit away from being one correct copy and one lie.
