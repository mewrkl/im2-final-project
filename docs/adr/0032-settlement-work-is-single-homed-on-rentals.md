# 0032: Settlement work is single-homed on Rentals; Deposits is the ledger

- Status: Accepted
- Date: 2026-07-20
- Amends: 0022 (the derived settlement filter stands; this fixes where the
  work is DONE, which 0022 left split across two pages)

## Context

A rental is not finished when the equipment comes back — it is finished when
the deposit is resolved and any balance beyond it is settled. The data layer
already modelled that correctly (ADR-0022/0029: `unsettled`, `balance_owed`,
`completed` derived from the Deposits row), but three surfaces presented the
same work in three vocabularies: the Rentals page (settlement pills), the
Deposits page (an independent `uncovered_status` pill row plus its own Held
queue and resolve modal), and the Dashboard ("Needs attention", plus an
"Outstanding balances" tile pointing at Deposits). Staff had two competing
queues for one job, while the *guided* settle flow (ADR-0017) was already the
intended resolve path — making the Deposits-page queue the duplicate.

Re-opening the stored-vs-derived question was part of this deliberation: the
owner proposed adding `Completed` to the rental status enum so that "returned"
and "finished" were visibly different states. That was rejected and ADR-0022
reaffirmed — see Consequences.

## Options considered

- **Single-home on Rentals (chosen):** the rental page owns "is this rental
  done?"; Deposits keeps only the facts Rentals cannot express. One queue,
  one vocabulary, and it matches how staff actually think ("this rental isn't
  finished").
- **Single-home on Deposits:** settlement is fundamentally about money, and
  the deposit row *is* the settlement record — but it forces staff to reason
  about a rental's completeness from a child entity, and the guided settle
  flow already starts from the rental.
- **A third, dedicated Settlement page:** conceptually cleanest separation —
  but adds a page to build, defend, and navigate, duplicating a filter that
  already exists.
- **Leave both queues:** zero work, and each page stays independently
  coherent — at the cost of the ambiguity that prompted this.

## Decision

The Rentals page is the only settlement work queue. `balance_owed` gains its
own indented section on the All tab (a visible drill-down inside Unsettled),
and the Dashboard's balance tile is relabelled "Balance owed" and retargeted
to `/rentals?settlement=balance_owed`. The Deposits page drops **only** the
`Outstanding` balance pill and becomes the financial ledger.

## Consequences

One word per concept across dashboard tile, pill, section bar, and row badge.
**Given up:** the deposit-first workflow — staff who think "which deposits am
I still holding?" now start from a different page than staff chasing a
balance; and slice-additivity on the Rentals landing, since the new section
double-counts (Unsettled ⊇ Balance owed), so no surface may sum section
counts. `Paid` and `Written Off` deliberately stayed on Deposits: the Rentals
`completed` predicate is "no Outstanding balance", which collapses a paid
balance and a written-off one into one indistinguishable slice, so removing
the whole facet would have made "which balances did we write off?"
unanswerable anywhere. `?uncovered=Outstanding` still filters if deep-linked;
it simply has no pill.

`Completed` stays derived, not stored: a `Rentals` column depending
transitively on `Deposits` violates 3NF, no rental-owned transition would
write it (the deposits service would be mutating the rentals table), MySQL
offers no cross-table CHECK to catch the resulting drift, and it would be a
half-migration — `balance_owed` is a nested escalation that cannot become a
sibling status, so one of three settlement states would be stored while
`Returned` silently came to mean "unsettled".

## Generalizes to

**Put the work queue on the entity the question is about, not the entity the
data lives on.** When a child record holds the facts but users reason about
the parent ("is this rental done?"), surface the queue on the parent via
derived predicates and demote the child to a record they consult. Does NOT
hold when the child has states the parent's predicates cannot express — keep
those on the child, or the information becomes unreachable — nor when
different roles genuinely own the two entities (a finance team working
deposits independently of a floor team working rentals), where two queues is
the correct answer rather than a duplication.
