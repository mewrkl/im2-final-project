# ADR-0013: Deposit derived from replacement cost — a per-category risk percentage, not a stored per-unit amount

- **Status:** Accepted — schema delta **pending** (this record precedes the implementation)
- **Date:** 2026-07-15 (owner interview)
- **Related:** amends D7 a second time; builds on D11 (`replacement_cost`); D3
  (Settings as the config home); ADR-0007 (snapshots)

## Context

`Inventory.deposit_amount` is a bare number an admin types at registration.
Checkout sums it; nothing anywhere states what determines it. D7 recorded the
*mechanism* (sum of per-unit deposits, staff-overridable) but never the
*policy*, so "how is the deposit amount determined?" — a question a panel will
ask, and the shop's customers implicitly ask — has no answer on record.

Auditing the seeded amounts against real July-2026 PH street prices showed the
intuition-typed numbers were incoherent: the RF 24-70mm f/2.8L (₱130,998 at
Henry's) carried an ₱8,000 deposit — **6.1%** of replacement — while the Godox
SL60W (₱5,990) carried ₱3,000 — **50%**. The direction was sound (small
pocketable items got proportionally more) but there was no rule, so expensive
glass drifted below any defensible floor while cheap gear drifted far above it.

The equipment-rental trade prices this risk consistently: damage-waiver
programs cap renter liability at 10–25% of replacement value (LensRentals'
LensCap 10%, LensProToGo 10%, CameraLensRentals 15%, Camera Solutions 25%).
D11 already added `replacement_cost` to anchor loss charges — meaning the
anchor for a derived deposit now exists on every unit.

## Decision

**The deposit is derived, never stored per unit:**

```
per-unit deposit = ROUND(replacement_cost × percentage / 100, 2)
rental deposit   = SUM over the rented units    (staff override unchanged)
```

The percentage resolves per equipment class:
`Equipment_Categories.deposit_percentage DECIMAL(5,2) NULL`, falling back to a
house default `Settings.deposit_percentage DECIMAL(5,2) NOT NULL DEFAULT 10.00`
(both CHECK 0–100). `Inventory.deposit_amount` is dropped; the API keeps
exposing the derived figure under that name so consumers are unaffected.

The rates are weighted by **theft/loss risk, not value**:

| Category | Rate | Reasoning |
|---|---|---|
| Camera Bodies | inherit 10% | Serialized and hard to fence; the real risk is damage, which assessments already charge for |
| Lenses | 12% | Highest true risk: near-body value, far more portable, liquid serial-indifferent resale |
| Lighting | inherit 10% | Bulky, thin resale market |
| Tripods | 8% | Below the floor deliberately: nobody steals a tripod; a floor rate would only punish honest customers |
| Accessories | 20% | Above the floor deliberately: a memory card at 10% carries a deposit worth less than the card used — "losing" it would be profitable. The deposit must beat the temptation, not merely track the value |

10% as the house floor is LensRentals' own deductible — the bottom of the
industry band, chosen because a deposit is a liquidity barrier for
price-sensitive PH renters even though it is refunded.

Three rules the implementation must follow:

1. **ROUND per unit, then SUM** — identically in SQL and in the client
   preview. `Σ ROUND(x)` ≠ `ROUND(Σ x)`, and the per-unit figures are displayed
   beside the total, so they must visibly add up.
2. **`Deposits.amount` stays the frozen snapshot (ADR-0007), so the percentage
   gets no snapshot column** — same argument as D11's `charge_to_customer`: the
   amount is written once inside the checkout transaction and never recomputed,
   so a later rate edit changes future rentals only.
3. **A percentage needs its own validator.** The shared `money()` bound is the
   DECIMAL(10,2) maximum, so it would accept a 5000% rate; a 0–100-bounded
   `percent()` is required.

## Consequences

"Why this amount?" now has a data answer: every deposit traces to a sourced
replacement cost and a stated class rate, and editing policy means editing one
or two numbers, not re-typing fourteen deposits.

Deposits on the under-secured glass roughly double (RF 24-70: ₱8,000 →
₱15,720) while over-secured small items fall (SL60W: ₱3,000 → ₱599). Seed,
tests, and the demo script's rehearsed figures all shift and must be
recomputed together.

**What was given up.** Per-unit deposit tuning: a beat-up body can no longer
carry its own discounted deposit — the rental-level `deposit_override` at
checkout is the only exception hatch, and it is per-rental, not per-unit. The
single-knob simplicity of one global rate (a category override chain is two
places to look when a number surprises). And the local-market alternative —
PH shops commonly hold ₱500–₱1,000 against identity documents instead — was
consciously not taken (see Rejected alternatives). One caveat inherited from
D11: `replacement_cost` reflects today's street price, and a clearance-priced
superseded model (the A7 IV) under-covers the true cost of replacing it with
its successor; keeping the column current is an operational duty, and the
derived deposit is only as honest as its anchor.

## Rejected alternatives

- **Keep the admin-typed `deposit_amount`, add written guidance only.** Zero
  schema risk, but the policy stays advisory: nothing prevents the next unit
  drifting to 6% or 50% again, and the register would still record intuition.
- **One global percentage in Settings only.** Simplest schema, but provably
  wrong on the seed itself: no single rate covers both a pocketable ₱10,950
  card and an ₱18,000 tripod — risk is a property of the equipment class.
- **A percentage stored per unit.** Maximum flexibility, but it recreates the
  original problem one level down: fourteen hand-typed rates instead of
  fourteen hand-typed deposits.
- **Percentage of the order total** (a common rental-software default). Scales
  with rental *duration*, not with what the renter is holding — a one-day
  rental of ₱150,000 of glass would carry a trivial deposit.
- **The PH identity-first posture: ₱500–₱1,000 flat, secured by documents.**
  A real strategic position local competitors run, and this system already
  holds the identity leg (masked gov-ID, D1). Rejected *for now* because it
  changes the shop's risk posture, not just the schema — without card
  pre-authorization the deposit is the only funded security — and because it
  deserves its own decision if taken, paired with customer risk-tiering
  (reduced deposits for proven repeat renters), which remains the recorded
  answer to the deposit-as-liquidity-barrier problem.
