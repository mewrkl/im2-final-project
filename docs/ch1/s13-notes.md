# s13 — Scope and Limitation — change notes

Full replacement of §1.3. Source of truth: `db/schema.sql`, the ADRs, and the
running app.

## §1.3.1 Scope

| Change | From (PDF) | To | Evidence |
|---|---|---|---|
| Table count | "10 normalized tables" | **eleven normalized domain tables, plus a single-row settings table** | 11 graded tables in `db/schema.sql` (incl. `Maintenance_Events`, ADR-0025); `Settings` supplemental |
| Inventory bullet | "replacement value" | **replacement cost**, + note the deposit is derived from it and the category deposit rate, not stored | ADR-0013; `deposit_amount` is not a column |
| Deposits bullet | amount / refund / status / date / notes | + **uncovered balance** recorded when charges exceed the deposit | ADR-0012 (`uncovered_amount` / `uncovered_status`) |
| Damage_Assessments bullet | "amount deducted from the deposit" | charge **computed by severity tier from replacement cost**; **voidable by an administrator** while deposit Held | ADR-0019, ADR-0031 |
| Maintenance bullet | "Maintenance_Logs … all preventive and corrective maintenance" | + **Maintenance_Events** append-only stage history. **FLAG / CARVE-OUT** | ADR-0025 |
| Reports bullet | "…summary of maintenance costs, and summary of penalty collecting" (old five) | current report set: rental history, equipment availability, **equipment performance (utilization + maintenance cost)**, **deposit/penalty recovery**, **revenue by period** | ADR-0034; `client/src/pages/Reports.jsx` |
| Settings bullet | shop name/address/contact + late rate | + **default deposit rate** (admin-configurable) | ADR-0013; `Settings.deposit_percentage` |

Kept unchanged (verified still true): two account types + session login; landing
dashboard (held deposits, due-today/overdue); the five category names; grouped
Rentals/Rental_Items checkout; printable receipts; 3NF.

## §1.3.2 Limitations and Exclusions

Carried forward almost verbatim (all original exclusions still hold). Two
additions:

- **No advance reservations / customer-facing booking channel — a rental is
  created only at the counter.** The rental lifecycle was trimmed to
  Active/Returned/Overdue; `Reserved`/`Cancelled` were removed everywhere
  (ADR-0023). The system has no state that represents a booked-but-not-yet-checked-
  out rental.
- Made the "no online payment gateway" point explicit (the PDF implied it via
  "cannot pay online" + "ledger entries only"); no behavioral change.

## Maintenance carve-out

Same as s12: the `Maintenance_Events` addition (schema) is included so the table
count is right; the maintenance bullet wording is flagged for re-verify after the
parallel maintenance-page session lands.

## Font

Arial 12pt (rubric). `overused-font` finding on Arial is a deliberate false
positive.
