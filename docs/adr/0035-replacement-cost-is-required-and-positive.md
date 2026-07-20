# ADR-0035: Replacement cost is a required, strictly-positive field on every unit

- **Status:** Accepted
- **Date:** 2026-07-20 (owner interview)
- **Related:** tightens D11 (`replacement_cost` added, optional) and ADR-0013
  (deposit derived from it); shares the anchor with ADR-0019 (computed damage
  charge)

## Context

D11 added `Inventory.replacement_cost` as `DECIMAL(10,2) NOT NULL DEFAULT
0.00` and both the controller and the form treated it as optional: an omitted
value fell through to `0.00`, read as "not priced yet — staff will type the
loss charge by hand," exactly as the shop worked before the column existed.

Two later decisions turned that same column into a live financial anchor:

- **ADR-0013** derives the customer's refundable deposit from it
  (`replacement_cost × category %`).
- **ADR-0019** derives the damage charge from it.
- D11 itself anchors the lost / total-loss charge on it.

So a unit created with no replacement cost now silently rents with **a ₱0
deposit and ₱0 liability on both loss and damage** — three separate holes, none
surfaced anywhere in the UI. "Optional, defaults to 0" was a safe default when
the column was informational; it became a way to register an uninsured unit the
moment the deposit started deriving from it.

## Decision

`replacement_cost` is **required and strictly greater than 0** on both POST and
PUT. Enforced at the application layer:

- A new `positiveMoney()` validator (mirrors the existing `positiveInt()`):
  `money()` plus a `> 0` check. `money()` still allows 0 for fields where 0 is
  legitimate (a ₱0 daily rate on a giveaway); `positiveMoney()` is for anchors
  that must not be zero.
- The controller calls `positiveMoney(body.replacement_cost, ...)` — no more
  "omitted → 0" branch. PUT replaces it wholesale like every other field, so
  the rule holds on edit too.
- The client form marks the field `required`, validates `> 0`, and sets the
  input `min="0.01"`.

Enforced in the **app layer, not a DB `CHECK`** — deliberately, for the same
reason ADR-0006 keeps the "not in the future" rule out of a CHECK: a
`CHECK (replacement_cost > 0)` would reject the seed and any legacy rows sitting
at `0.00` and force a data migration for no safety the app guard doesn't
already give, and it can't return a helpful 400 message. The column keeps its
`NOT NULL DEFAULT 0.00` as a bare-insert backstop; the app is the authority.

## Consequences

Every new or edited unit now carries a real replacement cost, so its derived
deposit and its loss/damage charges are all non-zero and defensible. "What
stops a ₱0-deposit unit?" — a question a panel can ask — now has an answer.

Editing a legacy unit that still sits at `0.00` forces staff to price it before
they can save. That is the intended behavior: the edit surfaces the hole rather
than silently preserving it.

**What was given up.** The "register now, price later" workflow: a unit that
arrives before the shop has looked up its street price can no longer be entered
with the cost left blank — staff must put a number in, even a rough one, at
registration. We judged that acceptable because an unpriced unit is exactly the
one that should not yet be rentable, and a rough number beats a silent zero.
Also given up: any genuinely zero-value unit (a bundled freebie) now needs a
nominal positive cost or a future soft-warning path — none exists in today's
fleet, so it was not built.

## Rejected alternatives

- **Warn but allow (soft required).** Keeps the "price later" workflow, but a
  warning staff can click past is exactly how the incoherent seeded numbers got
  in under D7; a rentable unit with no funded security is not a state worth
  letting through.
- **DB `CHECK (replacement_cost > 0)`.** Strongest guarantee, but rejected: it
  breaks existing `0.00` rows and the seed, forces a migration, and cannot
  produce a usable error message. The app guard covers every write path the
  system has.
- **Require non-empty but allow 0.** Useless — the column already defaults to
  `0.00`, so "non-empty" is satisfied by the zero it is trying to prevent. The
  meaningful floor is `> 0`.

## Generalizes to

When a field stops being informational and becomes an input to a computation —
especially a money computation — its "optional, defaults to 0" contract has to
be re-examined: a default that was harmless as a display value can become a
silent hole once something divides, multiplies, or derives from it. The guard
belongs wherever the value can be evaluated with a helpful message (here, the
app layer), and the strictness (`> 0`, not merely "present") should match what
the computation actually needs.
