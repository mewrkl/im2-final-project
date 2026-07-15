# ADR-0012: Customer liability beyond the deposit — two columns on Deposits, not a receivables table

- **Status:** Accepted
- **Date:** 2026-07-15 (owner interview)
- **Related:** D7/D11 (`replacement_cost` anchors the loss charge), D12 (shortfall
  recorded), D13 (settle only a closed-out rental); ADR-0007 (snapshots),
  ADR-0008 (FK tiers), ADR-0011 (state-rich seed)

## Context

A rented unit can be lost, and the deposit held against it is not what the unit is
worth — a ₱5,000 deposit against a ₱6,500 memory card, a ₱15,000 deposit against a
₱145,000 camera body. So a loss routinely costs more than the deposit can absorb.

The system already computed that gap. `db/deposits.js`'s A7 suggestion SQL has always
selected `uncovered = GREATEST(penalty + damage − deposit, 0)`. But it was never
stored: its only consumer in the entire codebase was a hint string in the resolve
modal reading "₱X is not covered by the deposit — consider Forfeited". Resolution then
forfeited the deposit, floored the refund at 0, and the remainder ceased to exist. The
shop had no record of what it was owed, no way to report it, and no way to mark it
collected.

Three further gaps sat alongside it. Nothing linked a `Lost` line to a charge, so the
seed's own lost memory card carried a ₱5,000 forfeit with no assessment stating why —
the exact "deposit tracked informally, disputes about amounts" failure this system
exists to eliminate. `resolve()` never read its own suggestion, so a Full Refund on a
rental carrying ₱30,000 of damage charges succeeded silently. And a deposit could be
Forfeited against a still-`Overdue` rental — which looked like the answer for a customer
who absconded, but was a dead end: the units stayed `Rented Out` forever and
`damage.service.js` refuses any line with `returned_at IS NULL`, so the loss could never
be recorded at all.

## Decision

**Record the shortfall as two columns on the existing `Deposits` row**, and make the
settlement path single and honest.

```sql
uncovered_amount DECIMAL(10,2) NULL,   -- charges − (deposit kept back), when positive
uncovered_status ENUM('Outstanding','Paid','Written Off') NULL,
CONSTRAINT chk_deposit_uncovered      CHECK (uncovered_amount IS NULL OR uncovered_amount > 0),
CONSTRAINT chk_deposit_uncovered_pair CHECK ((uncovered_amount IS NULL) = (uncovered_status IS NULL))
```

Four rules follow it:

1. **A deposit resolves only once its rental is closed out** (Returned/Cancelled). A
   customer who never returns is closed out through the *existing* return endpoint with
   the missing units marked `Lost` — which retires them, opens the assessment path, and
   accrues the penalty. No new endpoint and no new rental status: the return flow already
   accepted `Lost` on an `Overdue` rental and retired the unit.
2. **Every `Lost` line must carry an assessment** before its deposit can be settled.
3. **A Full Refund is rejected while charges stand.**
4. **`Lost` implies `severity = 'Total Loss'`**, and a Total Loss retires the unit and
   cannot spawn maintenance. The converse stays open: an item can come back Damaged and
   still be beyond repair — which previously sent it straight back to `Available`.

`uncovered_amount` is a **snapshot** (ADR-0007), taken at resolution and never
recomputed. It is keyed off the refund staff actually chose, not the suggestion: a
goodwill ₱1,000 refund on a rental owing ₱16,000 means the customer owes ₱4,000, not the
₱3,000 the suggestion assumed. Settling only ever moves `uncovered_status`; what was owed
is a financial record and is never rewritten. To keep the snapshot honest, an assessment
is refused once the deposit is resolved.

**Resolution is therefore a transaction, not the lone guarded UPDATE the other
resolve-style endpoints use** (ADR-0005). This is the one place that pattern was not
enough, and the reason is worth stating plainly: a guarded `WHERE status = 'Held'` UPDATE
serializes two *resolutions*, but an INSERT into `Damage_Assessments` is invisible to it.
Resolution reads the rental's charges and writes a figure derived from them, so those two
steps must be atomic against a concurrent `POST /api/damage` — otherwise both calls
succeed, the charge lands after the shortfall was computed, and the result is a rental
with charges on record and nobody owing them. Both flows now X-lock the same `Deposits`
row (`FOR UPDATE`), which is what actually enforces the "refused once resolved" rule above
— the status check alone only held when nothing ran concurrently.

The lock is deliberately on `Deposits` **alone**, never joined to `Rentals`: the return
flow locks `Rentals → Rental_Items` and the damage flow locks `Rental_Items → Deposits`,
so a resolution that also locked `Rentals` would close a deadlock cycle across the three.
Damage keeps the `Rental_Items → Deposits` order; resolution takes only `Deposits` and
reads everything else non-locking.

`> 0` (not `>= 0`) makes NULL the **only** representation of "nothing owed" — two
encodings of one fact is how you end up with rows that owe ₱0.00. The paired CHECK
refuses a half-populated row in either direction, including half-*clearing* one.

## Consequences

The money owed after a loss is now a stored, queryable, reportable fact with a lifecycle
staff can close. A grader asking "the lens cost ₱50,000 and you held ₱5,000 — where does
the other ₱45,000 go?" gets an answer that is on the record rather than in a sentence.

Ten domain tables and the ERD are unchanged, so the data dictionary gains rows rather
than the diagram gaining an entity.

**What was given up.** No partial payments: `Outstanding → Paid | Written Off` is
all-or-nothing, and "₱20,000 of the ₱45,000, on July 20th, collected by Ana" is not
expressible. One shortfall per rental, since `Deposits` is 1:1 with `Rentals` (
`uq_deposit_rental`), so one payment settling balances across three rentals cannot be
modelled either. Both are deliberate: collection is already a documented non-goal (§4 —
ledger entries, not real money movement), and a single-location shop chasing a lost lens
pursues it via the gov-ID on file, not an instalment plan.

Removing `'Overdue'` from the resolvable statuses **reverses previously shipped
behaviour** and changed its tests. The old path could keep the money; it could not say
what for.

The 3NF defense must be stated precisely: **this is modeling parsimony, not a
normalization requirement.** 3NF permits both this and a `Customer_Charges` table —
`uncovered_amount` does not determine `uncovered_status` (two identical ₱1,200 shortfalls
can sit at `Outstanding` and `Written Off`), so there is no transitive dependency, and
the pair CHECK encodes co-existence, not a functional dependency. Claiming 3NF *forced*
this design would be an overreach. The honest reason is that `Deposits` already models a
two-phase settlement — `refund_amount`, `method`, and `resolved_at` are all
NULL-until-resolved phase-2 columns — and these are that same event's other half: what
the shop gives back, and what it is still owed.

If partial payments or cross-rental netting are ever needed, that is the trigger to
extract `Customer_Charges`, and the extraction is additive: `uncovered_amount` becomes
the first charge row's value.

## Rejected alternatives

- **A `Customer_Charges` table (11 domain tables).** Models a receivable properly and
  allows several charges per rental. But a lumped `amount_paid` on it is exactly the
  undeclared redundancy ADR-0007 rejects, so it buys the entity without the payment
  history — an ERD redraw and a data-dictionary/PRD/defense rewrite for a partial win.
- **`Charges` + `Charge_Payments` (12 domain tables).** The properly normalized
  receivable: real partial payments with date, method and collecting staff, and
  per-customer balances across rentals. Genuinely richer, and the strongest modeling
  showcase — but a new four-layer module, new UI, and the full documentation ripple, for
  a workflow (instalment payments) this shop does not run.
- **Persist nothing; keep the advisory hint.** Defensible under the ledger-entries-only
  non-goal, and zero schema change. Rejected because the shortfall would remain a
  transient UI string: "so where does the ₱45,000 go?" would be answered by a free-text
  note, which is the informal tracking the project exists to replace.
- **A CHECK tying `uncovered_*` to `resolved_at`.** Would stop a `Held` deposit carrying
  a shortfall. Rejected for consistency: the table already leaves resolution coherence to
  the service layer's guarded `WHERE status = 'Held'` UPDATE and does not tie
  `refund_amount`/`method`/`resolved_at` to `status` either. Guarding one phase-2 trio in
  the DB and not the other would be harder to defend than guarding neither.
- **A new `'Lost'`/`'Written Off'` rental status, or a dedicated declare-loss endpoint.**
  Rejected as redundant: the return flow already does exactly this, and a second path
  would duplicate the penalty, retirement, and coverage logic while amending D5/D6.
