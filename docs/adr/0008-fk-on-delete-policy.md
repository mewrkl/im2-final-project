# ADR-0008: Foreign-key ON DELETE policy — RESTRICT / CASCADE / SET NULL tiers

- **Status:** Accepted
- **Date:** 2026-07-07
- **Related:** PRD §6 DB criteria; schema delta #7 (damage FK CASCADE →
  RESTRICT); data-dictionary "Cross-cutting notes"

## Context

The grading criteria require every FK's `ON DELETE`/`ON UPDATE` action to be
chosen deliberately. The pre-architecture review found exactly one
inconsistency — `Damage_Assessments` (which carries `repair_cost` and
`charge_to_customer`) originally cascaded away with its parent — and it was
fixed. This ADR records the policy so future FKs follow it instead of being
chosen ad hoc.

## Decision

Three tiers, by relationship semantics:

- **`ON DELETE RESTRICT` (default)** — every link touching a financial or
  accountability record: Rentals→Customers/Staff_Users,
  Rental_Items→Inventory, Deposits→Rentals, Late_Penalties→Rentals,
  Damage_Assessments→Rental_Items/Staff_Users, Maintenance_Logs→Inventory,
  Inventory→Equipment_Categories. Nothing with money or accountability on it
  can vanish via a parent delete; the correct operation on this ledger-like
  data is *deactivate*, not delete.
- **`ON DELETE CASCADE` (composition only)** — two:
  Rentals→Rental_Items and Maintenance_Events→Maintenance_Logs. A line has no
  meaning without its header; note the chain stops there because Deposits,
  Late_Penalties, and Damage_Assessments all RESTRICT back to the
  rental/lines, so a rental with any financial children cannot be deleted at
  all.

  *Amended 2026-07-19 (ADR-0025)* to admit a second, narrowly-scoped case:
  **non-financial child audit rows whose parent's deletion makes them
  meaningless.** `Maintenance_Events` records how a maintenance log moved
  between stages; an event orphaned from its log is not a ledger entry worth
  protecting, it is noise. RESTRICT here would not guard the parent so much as
  make it permanently undeletable — and it would break the teardown of every
  maintenance test fixture, all of which delete their logs. Note the child's
  OTHER FK, `recorded_by`→Staff_Users, stays RESTRICT: who performed the work
  is exactly the accountability the first tier protects.
- **`ON DELETE SET NULL` (optional link only)** — exactly one:
  `Maintenance_Logs.assessment_id`→Damage_Assessments. Most maintenance is not
  damage-driven; if an assessment were ever removed, the log survives with the
  link cleared.

The tier follows what the child MEANS, not a house default: financial records
restrict, optional provenance nulls, and audit rows whose parent is gone
cascade.
- **`ON UPDATE CASCADE` everywhere** — harmless with AUTO_INCREMENT surrogate
  keys (they never change) and uniform.

## Consequences

Delete behavior is predictable from the relationship's meaning, and the
whole policy fits in three sentences a grader can verify line-by-line against
the schema. Deleting operational parents is intentionally hard.

Rejected alternatives:
- **CASCADE by default** — silently erases deposits, penalties, and damage
  charges with a parent delete; the review flagged the one instance and it was
  removed.
- **Leaving actions implicit** — MySQL defaults to RESTRICT anyway, but the
  criteria (and a viva) demand *visible, deliberate* choices.
