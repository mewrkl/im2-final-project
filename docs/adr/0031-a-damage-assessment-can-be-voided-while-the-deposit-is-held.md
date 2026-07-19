# 0031: A damage assessment can be voided, but only while the deposit is Held

- Status: Accepted
- Date: 2026-07-19
- Related: ADR-0007 (shortfall frozen at resolution), ADR-0016 (unassessed
  lines gate deposit resolution), ADR-0018, ADR-0025 (append-only history),
  ADR-0030 (the sibling admin gate)

## Context

Everything downstream of a rental return is append-only by decision, not by
accident: a deposit resolves once, its shortfall is frozen, a penalty leaves
`Pending` once, and a damage assessment could be filed once and never
amended. `Damage_Assessments` had no lifecycle column at all, and its FK to
`Rental_Items` is `ON DELETE RESTRICT` specifically so the financial figures
cannot be deleted. So a staff member who picked the wrong severity, typed the
wrong cost, or assessed the wrong line had no recourse whatsoever.

That is a real cost with no matching benefit. The irreversibility exists to
stop a *settled* record being rewritten — but before the deposit settles,
nothing has been promised to anyone. The assessment is a working figure, and
the system was treating it as if it were already banked.

The trigger was a staff mis-filing scenario. Note what it is *not*: the
Damaged-vs-Lost choice is made in the return modal, not here, and `Lost`
retires the unit irreversibly. This record does not address that.

## Options considered

- **Leave it append-only, add confirmation friction instead:** cheapest, no
  schema change, and consistent with the existing decisions. But confirmation
  does not help the staffer who confidently typed the wrong number.
- **Allow editing the assessment in place:** the most direct fix. Rejected —
  it destroys the original figures, so a dispute has nothing to point at, and
  it makes the "who assessed this, at what" stamp a lie.
- **Hard-delete the row:** blocked by the `ON DELETE RESTRICT` FK, and would
  erase a financial record. Rejected on both counts.
- **Void: supersede the row, keep it readable, admin-only, bounded window
  (chosen):** costs four columns, a CHECK, and three refusal gates.
- **A `Damage_Events` child table (ADR-0025's shape):** consistent with
  maintenance history. Rejected for the same reason as ADR-0030 — one
  terminal transition with no un-void is a nullable column set, not a
  repeating group.

## Decision

An administrator may void an assessment, with a required reason, **only while
the rental's deposit is still `Held`**. The row is marked `Voided`, never
deleted, and its `repair_cost`/`charge_to_customer` stay readable.

Three refusals keep it honest, each closing a way the void could corrupt state:

1. **Deposit already resolved → 409.** The shortfall is frozen (ADR-0007);
   voiding after that would falsify a settled record.
2. **Severity is `Total Loss` → 409.** Such an assessment retired the unit,
   and retirement is deliberately one-way. Voiding without un-retiring would
   leave a permanently dead unit with nothing on file explaining why — worse
   than the mistake. This feature corrects what a unit *cost*, not whether it
   still exists.
3. **A spawned maintenance log is still open → 409.** Cancelling a log
   already demands a reason and writes a `Maintenance_Events` row; the void
   requires that path be used first rather than duplicating or skipping it.

Two consequences make the void *safe* rather than merely possible, and both
are single-predicate changes:

- **The charge leaves the deposit arithmetic.** `da.status = 'Active'` is
  added to the one shared `CHARGES_FROM` fragment, so the suggestion staff see
  and the shortfall actually stored can never disagree.
- **"Unassessed" is redefined as "no *active* assessment"** (amending
  ADR-0016). A voided line re-blocks deposit resolution until it is
  re-assessed — so you cannot void your way into settling a deposit with an
  uncharged Damaged line. The duplicate-check on create is scoped the same
  way, or voiding would be a dead end with no path to refile.

## Consequences

The common mistake — wrong severity, wrong cost, wrong line — is now
correctable by an administrator, with the original figures and the reason both
on the record. No UNIQUE index was needed to keep "one active assessment per
line": there never was one (the rule was always enforced under a row lock),
which is fortunate, because MySQL has no partial indexes and a UNIQUE on
`rental_item_id` would have made this design impossible.

**Given up:** the settlement chain is no longer uniformly append-only, so
"nothing here can be undone" stops being true as a blanket claim and has to be
stated with its boundary. The `Total Loss` refusal means the most expensive
mistake is still the least correctable — precisely inverted from where you
would want the escape hatch, and the honest gap in this feature. Staff must
now find an administrator. A voided assessment silently changes what the
deposit suggestion says between two page loads, which will surprise someone.
And `voided_by` had to drop its referential action (errno 3823, see ADR-0030).

## Generalizes to

**Make a record correctable for exactly as long as nothing downstream has
relied on it.** The useful boundary is rarely "never" or "always" — it is the
moment some other party consumes the value: an invoice is sent, a refund is
paid, a shortfall is frozen. Before that line the record is a draft; after it,
amending is falsification. Find the consuming event and gate on *it*, rather
than defaulting to permanent immutability and making users live with typos.

**A supersession flag is only half the change — the other half is every
query that assumed the row still counted.** Adding `status` is easy; the work
is finding the aggregate, the uniqueness rule, and the "does this exist yet"
gate that all silently meant "active". Miss one and the system holds two
contradictory beliefs, with money in between. Does NOT hold where regulation
or an external ledger requires true immutability, or where the downstream
consumer cannot be identified — if you cannot name the event that closes the
window, you do not have a window, and append-only is the safer default.
