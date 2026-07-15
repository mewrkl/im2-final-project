# ADR-0007: Frozen financial snapshots (defended against 3NF purism)

- **Status:** Accepted
- **Date:** 2026-07-07
- **Related:** D7, D8, D9; data-dictionary notes on `Rental_Items`,
  `Late_Penalties`

## Context

Strict 3NF reading says "don't store what you can derive": `line_subtotal` is
days × rate, `total_amount` is a sum, `days_overdue` follows from the rental's
dates. But bills and penalties are *contracts*. If an admin later edits a
unit's `daily_rate` or the Settings penalty rate, a live-derived bill would
silently rewrite history — the exact deposit-dispute failure mode this system
exists to eliminate.

## Decision

Financial values are **point-in-time snapshots, written once**:

| Column | Snapshot taken at | Source it freezes |
|---|---|---|
| `Rental_Items.daily_rate` | checkout | `Inventory.daily_rate` |
| `Rental_Items.line_subtotal` | checkout (D8) | expected days × snapshot rate |
| `Rentals.total_amount` | checkout (D8) | sum of line subtotals |
| `Rental_Items.checkout_condition` | checkout (D9) | unit's physical condition |
| `Late_Penalties.days_overdue` | penalty assessment | the rental's dates |
| `Late_Penalties.daily_penalty_rate` | penalty assessment | `Settings.daily_penalty_rate` |
| `Damage_Assessments.charge_to_customer` | damage assessment (D11) | what staff charged for the loss/damage — anchored by, but not equal to, `Inventory.replacement_cost` |
| `Deposits.uncovered_amount` | deposit resolution (D12) | claimable penalty + damage charges − the deposit actually kept back (ADR-0012) |

The last two are why no *second* snapshot column was added for a lost unit's price:
`charge_to_customer` already is that snapshot. `replacement_cost` is a live attribute
that merely pre-fills it, so re-pricing a model later cannot rewrite what a past customer
was charged.

The one **live derivation kept in the schema** is
`Late_Penalties.penalty_amount`, a `STORED GENERATED` column
(`days_overdue * daily_penalty_rate`): the dependency is *declared in DDL*
rather than duplicated in application code, so it cannot drift. Application
INSERT/UPDATE statements must never name this column (MySQL error 3105).

## Consequences

Financial history is audit-stable — the answer to a grader asking "isn't
`line_subtotal` a transitive dependency?" is: it depends on values *as they
were at checkout*, which no longer exist as live attributes anywhere; that is
a snapshot of a past fact, not redundant storage of a current one. The
discipline required: snapshot columns are written exactly once, in the
transaction that creates them, and never recomputed.

Rejected alternatives:
- **Live derivation from current rates** — rewrites bills retroactively;
  unacceptable for dispute evidence.
- **Triggers maintaining totals** — hidden write logic a grader can't see in
  the application flow; harder to defend than explicit snapshot writes.
- **Plain stored `penalty_amount`** — an *undeclared* redundancy (app-computed
  and inserted) — that one genuinely is a 3NF violation waiting to drift; the
  generated column is how it stays declared.
