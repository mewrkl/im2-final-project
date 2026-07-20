# Build plan — Deposit derived from replacement cost (ADR-0013)

**Spec:** `docs/adr/0013-deposit-derived-from-replacement-cost.md` (Accepted; schema delta pending)
**Reconciled against tree:** commit `c2a2433` (2026-07-20)
**Mode:** full protocol (schema-changing, cross-cutting server + client + seed + docs)

## Progress log

- **2026-07-20** — Slice code landed: **T-01** (schema delta), **T-02** (`percent()` validator), **T-03** (derivation in `deposits.js create()`), **T-04** (`inventory.js` derived projection + column dropped from writes/lock), **T-05** (controller/service stop reading the field). **T-07** (`PercentInput`) built. **T-11 + T-12** (reseed + full test reconciliation) done via builder.
- **2026-07-20 — CP-1 REACHED + VERIFIED + COMMITTED (`71900a0`).** Clean schema+seed load (no constraint violation); server 447/447, client 428/3-skipped (both independently re-run); DB reconciliation: 27/27 non-override deposits = the derivation, 3 overrides intentional; canaries live (unit 4 → 15719.76, unit 9 → 599.00). `PercentInput.jsx` and this plan left untracked (uncommitted) — PercentInput lands with T-08; plan per Q5.
- **2026-07-20 — CP-2 REACHED + COMMITTED (`a1ad793`).** Admin UI done: **T-06** (settings server carries `deposit_percentage`), **T-08** (Settings page rate field via PercentInput), **T-09** (category override — server + form + list column, blank = inherit), **T-10** (inventory form: dead Deposit input removed, replacement-cost + live derived preview). Server 449/449, client 429/3-skipped (both green). Derivation proven to respond to both category rate (unit 4 → 12%) and house fallback (unit 9 → 10%). `PercentInput.jsx` committed with T-08.
- **Remaining:** only **T-13** (docs — PRD/structure/demo/quiz sync + flip ADR-0013 status) — deliberately deferred by owner. `docs/plans/` (this file) still untracked per Q5.

## Overview

Today the deposit is a hand-typed `Inventory.deposit_amount` that checkout sums.
This replaces it with a *derived* figure: `ROUND(replacement_cost × pct / 100, 2)`
per unit, summed over the rented units, where `pct` resolves from the unit's
`Equipment_Categories.deposit_percentage` (NULL → house `Settings.deposit_percentage`,
default 10%). The stored column is dropped; the API keeps exposing the derived number
under the name `deposit_amount` so `Inventory.jsx` / `NewRental.jsx` need no changes.

## Story IDs (assigned from ADR-0013 — the ADR has no numbered stories)

- **S1** — `pct` resolves per category, house fallback (`Equipment_Categories.deposit_percentage` NULL → `Settings.deposit_percentage` default 10.00, both CHECK 0–100).
- **S2** — per-unit deposit = `ROUND(replacement_cost × pct/100, 2)`; rental deposit = SUM over units; staff override unchanged (override of exactly 0 still wins).
- **S3** — `Inventory.deposit_amount` dropped; every projection re-exposes the derived figure under that alias so consumers are unaffected.
- **S4** — ROUND-per-unit-then-SUM, identical in SQL and the client preview (`Σ ROUND(x)`, never `ROUND(Σ x)`); per-unit figures visibly add to the total.
- **S5** — `Deposits.amount` stays the frozen snapshot (ADR-0007); no percentage snapshot column; a later rate edit changes future rentals only.
- **S6** — a 0–100-bounded `percent()` validator (`money()` would accept 5000%).
- **S7** — seed re-priced with sourced PH `replacement_cost` + category rates; seeded `Deposits.amount` and `refund_amount` recomputed in lockstep (`chk_deposit_refund` boundary rows).
- **S8** — Settings gains an editable house-rate field through the full-replace `PUT /api/settings`.
- **S9** — register/docs synced (PRD D14 + D7 2nd amendment, `structure.md` checkout step, defense-quiz Q9, `demo.md` figures, data-dictionary), ADR-0013 status flipped to implemented.

## Design principle — who owns which "rate" (ADR-0013 addendum, 2026-07-20)

Two distinct knobs, gated differently, already matching the app's existing permission line:

- **Policy rate** (`Settings.deposit_percentage` house default + `Equipment_Categories.deposit_percentage`) — **Administrator-only.** Re-prices every future rental, so it's a management decision. Already enforced: `PUT /api/settings` carries `requireAdmin`; the category-rate edit (T-09) goes behind the same gate. This is what keeps "why this amount?" a *traceable policy* answer rather than intuition — the whole point of ADR-0013.
- **Per-rental deposit at checkout** (`deposit_override`) — **any staffer.** The derived figure is shown as the editable *default*, not a lock; the counter can type over it for one rental without touching policy or anyone else's deposit. Already `requireAuth`-only on the rentals routes; unchanged by this build. This is the "guide, not a lock" behavior.

Net: the number **guides**, it doesn't imprison — management owns the policy, staff adjust per rental. Honest caveat (deferred, not this build): free per-rental overrides slightly soften the traceable-policy story; the airtight fix is to *log* overrides (who + why), not to lock them.

## First vertical slice (depth before breadth)

Prove the whole pipe on one rental: **T-01 → T-03 → T-04 → T-11(minimal)**, then
**CP-1**: check out a rental whose units span two categories with different rates and
observe the Deposits row = the SQL-derived sum, matching the per-unit figures the
client preview shows. If that holds, no structural unknowns remain — everything else
is wiring more surfaces to the same derivation.

## Tasks

| ID | Delivers | Depends | Tier | Acceptance check |
|---|---|---|---|---|
| **T-01** `[SLICE]` | Schema delta: `Equipment_Categories.deposit_percentage DECIMAL(5,2) NULL CHECK 0–100`; `Settings.deposit_percentage DECIMAL(5,2) NOT NULL DEFAULT 10.00 CHECK 0–100`; **drop** `Inventory.deposit_amount` + `chk_inventory_deposit`. | — | STRONG | `mysql < db/schema.sql` loads clean; `SHOW COLUMNS` confirms the two new cols and that `Inventory.deposit_amount` is gone. (S1,S3,S5) |
| **T-02** | `percent()` validator in `server/src/shared/validate.js`. | — | WEAK | unit: `percent(101)`/`percent(-1)`/`percent('x')` throw; `percent(12.5)`→`12.5`. (S6) |
| **T-03** `[SLICE]` | `deposits.js create()` no-override branch derives `SUM(ROUND(replacement_cost × COALESCE(ec.deposit_percentage, s.deposit_percentage)/100, 2))` via JOIN `Equipment_Categories` + CROSS JOIN `Settings` singleton. **`lockByIds` untouched** (no FOR UPDATE on the shared rows). Override branch unchanged. | T-01 | STRONG | server test: a mixed-category checkout writes the derived sum; an override of `0` still wins. (S2,S4,S5) |
| **T-04** `[SLICE]` | `inventory.js`: project derived `ROUND(...) AS deposit_amount` in the list query (`:7`) and lock query (`:198`); **remove** `deposit_amount` from the create INSERT (`:125/:134`) and update UPDATE (`:152/:161`). | T-01 | STRONG | `GET /api/inventory` rows carry a `deposit_amount` equal to `ROUND(replacement_cost×pct/100,2)`; create/update no longer send the column. (S3,S4) |
| **T-05** | Inventory controller/service stop accepting a `deposit_amount` input (`controllers/inventory.js:43,67`; `inventory.service.js:72`). | T-04 | STRONG | POST/PUT inventory with no `deposit_amount` succeeds; sending one is ignored (or 400 — see Q3). (S3) |
| **T-06** | Settings read/write carries `deposit_percentage` end-to-end (`db/settings.js`, `controllers/settings.js` validated with `percent()`, full-replace `PUT`). | T-02 | STRONG | `GET /api/settings` returns the field; `PUT` round-trips it; `PUT` with a 150 rate → 400. (S8) |
| **T-07** | `PercentInput` form component (%-suffix, spinners suppressed). | — | WEAK | renders in a form; typing `12.5` yields value `12.5`; `%` affordance visible. (S8) |
| **T-08** | Settings page deposit-policy field wired to `PercentInput`. | T-06,T-07 | WEAK | Settings page shows current rate, edits it, `PUT` fires with all existing fields + `deposit_percentage`. (S8) |
| **T-09** | Category form optional `deposit_percentage` override field (blank = inherit). | T-07 | WEAK | editing a category can set/clear the rate; blank persists as NULL. (S1) |
| **T-10** | Inventory form: replace the Deposit input with `replacement_cost` + a live "derived deposit ≈ ₱X" helper. | T-05 | STRONG | the deposit input is gone; helper recomputes as replacement cost / category change. (S3) |
| **T-11** `[SLICE]` | Seed re-price: sourced `replacement_cost`, category rates (Lenses 12, Tripods 8, Accessories 20, Bodies/Lighting NULL→10), drop `deposit_amount` values; recompute seeded `Deposits.amount` **and** `refund_amount` in lockstep. | T-01 | STRONG | `mysql < db/seed.sql` loads with **no** CHECK violation (`chk_deposit_refund`, `chk_deposit_amount`); spot-check RF 24-70 deposit = ₱15,720. (S7) |
| **T-12** | Test reconciliation: `settings.test.js` `SEED_SETTINGS` + assertions; `deposits.test.js` derivation + override-0; inventory tests drop the deposit input; **fractional-rate rounding probe** (e.g. 12.75% × 148,998.50) proving `Σ ROUND` agreement SQL↔JS. | T-03,T-04,T-06,T-11 | STRONG | `npm test` green in both `server` and `client`. (S2,S4,S6,S7,S8) |
| **T-13** | Docs/register: PRD **D14** + D7 2nd amendment, `structure.md` checkout step, defense-quiz Q9, `demo.md` figures, data-dictionary sync, flip ADR-0013 status to implemented. | T-01…T-12 | STRONG | grep shows no "sum of typed deposit_amounts" language; ADR status line updated. (S9) |

## Checkpoints

- **CP-1** (after T-11 minimal) — check out a two-category rental; deposit = derived sum, per-unit figures add up on screen. *Full stop: run the app, do a real checkout.*
- **CP-2** (after T-10) — full admin loop: edit the house rate in Settings, set a category override, register a unit by replacement cost, check it out — every number tracks.
- **CP-3** (after T-12) — both suites green; fresh reseed clean.

## Risk register

- **R1 — dropping `deposit_amount` breaks a hidden consumer.** 8+ known sites enumerated (T-04/T-05); the report/rental `MAX(d.amount) AS deposit_amount` aliases read `Deposits.amount`, NOT the Inventory column, so they're safe — but confirm. **Fallback:** *soft-drop* — keep the column, stop reading/writing it, drop it in a follow-up — if an unlisted consumer surfaces at CP-1.
- **R2 — derivation JOIN serializes checkouts.** Putting the category/Settings read behind `FOR UPDATE` would lock shared rows. **Mitigation (hard rule):** the JOIN lives only in `create()`'s non-locking SELECT; `lockByIds` stays Inventory-only. Verified against the parked-checklist warning.
- **R3 — ROUND drift SQL vs client preview.** `Σ ROUND ≠ ROUND Σ`, and whole-% × whole-₱ never exercises ROUND. **Mitigation (spike-as-test):** the T-12 fractional-rate probe is the acceptance gate; NewRental must round per unit then sum, not sum floats.
- **R4 — seed CHECK violations.** Recomputing deposits without moving `refund_amount` trips `chk_deposit_refund` on boundary rows. **Mitigation:** T-11 moves them together; loading the seed is the check.
- **R5 — Settings full-replace PUT.** Adding a column silently breaks `SEED_SETTINGS` and any client form that omits it. **Mitigation:** T-06/T-08/T-12 add the field to every settings surface at once.

## Delegation handoffs (WEAK tasks)

### Handoff: T-02 — `percent()` validator
**Goal:** a `percent(value, field)` export that accepts a 0–100 number and rejects anything else.
**Context:** validators live in `server/src/shared/validate.js`; they throw the app's validation error (same class `money()` throws). Rates are `DECIMAL(5,2)` so two decimals are valid.
**Golden example:** `server/src/shared/validate.js:76` `money()` — mirror it exactly, but bound `0 ≤ n ≤ 100` instead of the DECIMAL(10,2) max, and name the field in the message the same way.
**Steps:** 1) copy the `money` function body; 2) rename to `percent`; 3) change the upper bound to `100` and lower to `0`; 4) keep the non-number / NaN rejection identical; 5) export it alongside `money`.
**Out of scope:** do not touch `money()` or any caller.
**Acceptance check:** add a unit test mirroring the money tests: `percent(12.5)===12.5`; `percent(101)`, `percent(-1)`, `percent('x')` each throw. `npm test` (server) green. (S6)

### Handoff: T-07 — `PercentInput` component
**Goal:** a controlled input that shows a `%` suffix and no spinner arrows.
**Context:** form inputs live in `client/src/components/form/`; they take `value`/`onChange` and spread `...rest`; Tailwind classes match the shared input style.
**Golden example:** `client/src/components/form/MoneyInput.jsx` — mirror it exactly, but the affordance is a trailing `%` on the RIGHT (MoneyInput has a leading `₱` on the left), and suppress number spinners. Deviations listed here are the ONLY deviations.
**Steps:** 1) copy `MoneyInput.jsx` to `PercentInput.jsx`; 2) move the adornment to the right (`pr-7` / adornment right, drop the left `pl-7`); 3) set the adornment glyph to `%`; 4) add `[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`; 5) keep `value`/`onChange`/`...rest` untouched.
**Out of scope:** do not edit `MoneyInput.jsx`.
**Acceptance check:** render in Settings (T-08); typing `12.5` yields `12.5`; `%` visible; no spin buttons. (S8)

### Handoff: T-08 — Settings deposit-policy field
**Goal:** the Settings page reads and edits `deposit_percentage`.
**Context:** `PUT /api/settings` is **full-replace** — the form must send every existing field plus the new one, or omitted fields reset. `deposit_percentage` comes from `GET /api/settings` after T-06.
**Golden example:** the existing `daily_penalty_rate` field in `client/src/pages/Settings.jsx` — mirror its state wiring, label, and submit inclusion exactly, but render it with `PercentInput` (T-07) instead of `MoneyInput`, labelled as the house deposit rate.
**Steps:** 1) add `deposit_percentage` to the form state seeded from the GET; 2) add a labelled `PercentInput` next to the penalty-rate field; 3) include it in the PUT body alongside the existing fields; 4) mirror `Settings.test.jsx`'s penalty-rate assertions for the new field.
**Out of scope:** do not change the penalty-rate or shop-info fields' behavior.
**Acceptance check:** `client` suite green; the PUT payload in the test contains `deposit_percentage` and all prior fields. (S8)

### Handoff: T-09 — Category form override field
**Goal:** a category can carry an optional `deposit_percentage` (blank = inherit the house rate).
**Context:** the column is `NULL`-able; blank in the form must persist as `NULL`, not `0` (0% is a real, different value).
**Golden example:** the existing `default_daily_rate` field in the category form component — mirror its wiring, but render with `PercentInput` and treat empty string as `null` on submit (default_daily_rate coerces empty to 0; this one must send `null`).
**Steps:** 1) add `deposit_percentage` to the category form state; 2) render a `PercentInput`, empty when the value is null; 3) on submit, map `'' → null`; 4) mirror the existing default-rate test for set and clear.
**Out of scope:** do not change `default_daily_rate` handling.
**Acceptance check:** setting `12` then clearing it round-trips as `12` then `null` via the API. (S1)

## Open questions

1. **Sourced prices** — the parked checklist has a July-2026 PH price list (R6 II 148,998, Z6 III 181,900, etc.). **RESOLVED (2026-07-20): use those as-is** for T-11. Owner may re-source later; a price edit is a one-column update, not a re-plan.
2. **Category names** — confirm the seed's category names map cleanly to the ADR's five classes (Camera Bodies / Lenses / Lighting / Tripods / Accessories) before assigning rates in T-11. *(Verify during T-11.)*
3. **Rejected `deposit_amount` input** — **RESOLVED (2026-07-20): ignore it silently** (Option A). The field is removed from the form, so no legitimate caller sends it, and the API already tolerates extra fields rather than 400-ing them. T-05 drops the input; it does not reject requests that still carry it.
4. **`deposit_override` cap** — **RESOLVED (2026-07-20): out of scope.** Stays unbounded (only `≥ 0`), per ADR. Revisit alongside the deferred override-logging idea.
5. **This file** — commit `plan.md` and the ADR status flip together, or keep the plan local (untracked) per the repo's no-AI-trace posture? *(Owner call at CP-3.)*
</content>
</invoke>
