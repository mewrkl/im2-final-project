# s12 — Objectives — change notes

Full replacement of §1.2. Source of truth: `db/schema.sql`, the ADRs cited below,
and the running app. The PDF's §1.2 (pp.3–4) predates several shipped changes.

## §1.2.1 General Objectives — one wording change

Added "damage assessment" and "a maintenance history for every equipment unit"
to the coverage sentence. The PDF listed only deposit tracking, penalty
computation, and refund management as the financial-accountability scope, which
undersold two now first-class subsystems. No claim removed.

## §1.2.2 Specific Objectives — table-by-table

**Table count is now 11 graded domain tables, not 10.** The PDF listed ten. A
`Maintenance_Events` bullet was added (ADR-0025). Verified: 11 graded tables in
`db/schema.sql` (Equipment_Categories, Inventory, Customers, Staff_Users, Rentals,
Rental_Items, Deposits, Damage_Assessments, Maintenance_Logs, **Maintenance_Events**,
Late_Penalties), plus supplemental `Settings` and `sessions`.

| Bullet | Change | Evidence |
|---|---|---|
| Equipment_Categories | Added "accessories" to the class list and noted the per-class default daily rate + deposit rate | `db/schema.sql` Equipment_Categories: `default_daily_rate`, `deposit_percentage` (ADR-0013); seed categories incl. Accessories |
| Inventory | "replacement value" → **replacement cost**; stated it is required and anchors both the derived deposit and any damage charge; removed any implication that a per-unit deposit is stored | `deposit_amount` is **not** a column — deposit derived `ROUND(replacement_cost × pct, 2)` (ADR-0013); `replacement_cost` required & > 0 (ADR-0035, `server/src/shared/validate.js` positiveMoney); damage charge anchored on replacement_cost (ADR-0019) |
| Deposits | Added the uncovered-balance clause (shortfall recorded on the same record) | `Deposits.uncovered_amount` / `uncovered_status` (ADR-0012) |
| Damage_Assessments | "amount deducted" → **computed from replacement cost by severity tier**; added admin **void** (with reason, while deposit Held) | tiers Minor 10 / Moderate 30 / Severe 60 / Total Loss 100 (ADR-0019); void lifecycle `status ENUM('Active','Voided')`, admin-only, deposit Held (ADR-0031) |
| Maintenance_Logs | **Kept deliberately high-level** (type, "quoted and final cost", "the stage the job has reached", prompting assessment). Did **not** commit to specific stage names. **CARVE-OUT / FLAG** | ADR-0024 (stages), ADR-0026 (estimated/actual cost). Schema is shipped, but the maintenance **page** is being edited in a parallel session — re-verify this bullet's wording after it lands |
| Maintenance_Events | **New bullet** — append-only stage history. **FLAG** (maintenance-related; schema shipped) | ADR-0025; `Maintenance_Events` table (from_stage/to_stage/note/recorded_by/recorded_at) |
| Late_Penalties | Added the resolution paths incl. admin-only waive-with-reason | `resolution_method ENUM('Deposit Deduction','Separate Payment')`; waive requires Administrator + `waive_reason` (ADR-0030) |
| SQL queries / reports | Rewrote the old five-item list to the current report set | See §1.3 note + `client/src/pages/Reports.jsx` |

## Reports wording (shared with s13)

Described at the **stable ADR-0034 level** — "rental history, equipment
performance (utilization + maintenance cost), deposit/penalty recovery, revenue by
period" — rather than committing to exact tab labels. `client/src/pages/Reports.jsx`
`TABS` is currently in the **dirty working tree** and the parallel UI session is
relabeling the recovery tabs; exact labels are owned by that session. The
four-question framing is stable regardless.

## Maintenance carve-out (per owner decision: "hold page/UI only")

Maintenance **schema** (tables, columns, stages) is treated as safe and is
reflected here so the table count is correct at 11. Maintenance **page/UI**
behavior wording is held. The two maintenance bullets above are flagged for
re-verification once the parallel maintenance-page session completes.
