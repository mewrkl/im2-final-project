# ADR-0019: Damage/loss charge is computed server-side from replacement cost

- **Status:** Accepted
- **Date:** 2026-07-19
- **Related:** ADR-0007 (frozen financial snapshots), ADR-0012 (customer liability
  beyond the deposit), ADR-0016 (unassessed-line gate), ADR-0018 (penalty decided
  before the deposit settles)

## Context

`Damage_Assessments.charge_to_customer` has always been a plain number staff
typed in. `client/src/content/terms.jsx`'s `DAMAGE_TIERS` (Minor 10% / Moderate
30% / Severe 60% / Total Loss 100% of the unit's `Inventory.replacement_cost`)
already states this as shop policy in the customer-facing Terms & Conditions —
but until now nothing in the code enforced it. A staffer could type any amount,
including one that contradicted the very disclosure the customer had just been
shown.

A charge derived from `replacement_cost` cannot be trusted from the request
body — a client-sent amount is exactly the thing being removed. It has to be
computed from the DB row read inside `damage.service.js`'s existing create
transaction, using the value already locked there.

Two edge cases forced a decision:
- **Unpriced units.** Some `Inventory` rows carry `replacement_cost = 0.00`
  (never priced). There is nothing to compute a percentage of.
- **Judgment calls.** A shop sometimes has a reason to charge something other
  than the formula — e.g. a customer negotiation, a unit worth more used than
  its listed replacement cost. Some escape hatch was needed, but not one every
  staffer could reach for.

## Decision

`charge_to_customer` is computed inside the transaction as
`DAMAGE_CHARGE_PERCENT[severity] * Inventory.replacement_cost / 100`, rounded
to 2dp — computed in integer cents, because multiplying the decimal value
directly loses half-cent boundaries downward (10% of 21.35 yields 2.13 rather
than 2.14) and that lost cent propagates into the refund and the uncovered
balance. It uses the same replacement_cost row already locked
(`Rental_Items -> Deposits -> Inventory`, unchanged order) for the Total-Loss/spawn-maintenance
checks — now locked unconditionally since every assessment needs the figure,
not only those two branches.

- On a **priced** unit (`replacement_cost > 0`), the request must not send
  `charge_to_customer` at all — 422 if it does, the same "must not be
  supplied" shape the codebase already uses for a penalty's stray
  `resolution_method`. An **Administrator** session (`req.session.user.role`,
  never the body) may send `charge_override` to replace the computed figure;
  a **Staff** session sending `charge_override` gets 400. `charge_override` is
  stored into the same `charge_to_customer` column — there is no new column.
- On an **unpriced** unit (`replacement_cost = 0.00`), the computed path has
  nothing to work from, so `charge_to_customer` is required from anyone
  (staff or admin) — 422 if absent. `charge_override` makes no sense here
  (nothing to override) and is rejected with 422 regardless of role.
- Lost lines keep the existing forced-`Total Loss` rule untouched; a Lost
  line's charge is just the 100% tier like any other Total Loss.
- `repair_cost` is untouched — it is the shop's internal repair/replacement
  cost, unrelated to what the customer is billed, and stays a manual staff
  entry.
- The tier percentages live once, server-side, in
  `server/src/shared/damageTiers.js` (`DAMAGE_CHARGE_PERCENT`). The client's
  `terms.jsx` copy (`DAMAGE_TIERS`) is a second, hand-kept-in-step copy for the
  disclosure text — the two packages cannot share a module, so nothing
  enforces they stay equal beyond a code comment on each side.
- No schema change: `charge_to_customer` and `Inventory.replacement_cost`
  already exist. Existing assessments (all manually priced) are left as-is —
  no migration, no rewrite of history.

## Consequences

The charge shown to a customer at checkout time (via the Terms & Conditions
percentages) and the charge actually billed can no longer drift apart for a
priced unit under normal staff use — the formula is the only path unless an
administrator deliberately overrides it, and that override is now an audited,
attributable act (still stored on the same row, still visible on the
assessment) rather than an ordinary staff keystroke.

**What was given up.** Staff-level judgment calls on a priced unit — a
staffer can no longer type a different number "because the customer
negotiated" or "because the manager said so on the phone"; that now requires
an administrator's session. This is deliberate: the whole point of computing
the charge is that a plain staff entry can no longer contradict the posted
policy. The cost is friction — an admin has to be involved, or logged in, to
depart from the formula at all — and unpriced units still require a fully
manual, unchecked number from anyone, which is exactly as exploitable as the
charge always was for that (rarer) case.

## Rejected alternatives

- **Keep `charge_to_customer` fully manual, just show the computed suggestion
  in the UI.** Rejected — a suggestion staff can freely ignore is not
  "computed," it's decoration. The disclosure in `terms.jsx` would keep saying
  one thing while any staffer could bill another.
- **No override at all — the formula is absolute.** Rejected — unpriced units
  make an unconditional formula impossible, and a shop realistically needs
  some path for an exceptional charge; gating it to Administrator keeps that
  path narrow and attributable instead of removing it.
- **Let the client compute and send the charge.** Rejected outright — a
  client-sent money amount is exactly what a billing-logic slice must not
  trust; the server re-reads `replacement_cost` from the same locked row it
  already reads for the Total-Loss/spawn checks.

## Generalizes to

Any billed figure that a written policy already states as a formula (a rate
card, a published fee schedule) should be computed from the record the policy
names, not typed in twice by different people — the same "compute it, and gate
any escape hatch behind a specific role" shape used here would apply the next
time such a formula gets written into the Terms & Conditions before the code
enforces it.
