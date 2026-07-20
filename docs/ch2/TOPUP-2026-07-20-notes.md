# ch2 top-up — 2026-07-20

Small corrections applied to the already-current ch2 sources while rebuilding
Chapter 1. Source of truth: `db/schema.sql` + the ADRs. These sit on top of the
2026-07-16 / 2026-07-20 rebuilds already recorded in the per-section `-notes.md`.

## s25-functional-requirements.html — 3 edits

1. **Serialized Inventory Tracking** — dropped "deposit amount" from the recorded
   fields and added that replacement cost is required and the deposit is *derived*
   from it + the category deposit rate. The PDF/earlier row implied a stored
   per-unit deposit; there is no `deposit_amount` column (ADR-0013), and
   `replacement_cost` is required and > 0 (ADR-0035).

2. **Assessment Void** — new row under Damage Assessment. Admin-only, only while
   the deposit is Held, records a required reason, marks the row Voided (not
   deleted), refused for a Total Loss or an assessment with an open spawned log
   (ADR-0031). The module previously had only Documentation / Linkage /
   Total-Loss Write-Off.

3. **Penalty Resolution** — added that waiving is reserved to an administrator and
   requires a recorded reason (ADR-0030). Deduct-from-deposit and pay-separately
   remain open to any staff.

## s26-access-security.html — 2 edits

4. **Administrator role bullet** — added "waive a late penalty or void a damage
   assessment (each requiring a recorded reason)" to the admin-only function list
   (ADR-0030 / ADR-0031).

5. **Table 9 (Role privilege summary)** — new row "Waive a late penalty; void a
   damage assessment (with reason)" — Staff No, Administrator Yes.

## Not changed (verified, deliberately left alone)

- **Font.** s21/s23/s25/s26 already declare `Arial, ... 12pt`. The older
  README/notes claim that s21/s23/s25 "still ship Times New Roman" is **stale** —
  no font fix was needed. (`overused-font` design-hook findings on Arial are
  intentional; Arial is the rubric font.)
- **Reports row (s25 Operational Reports).** Left at the stable ADR-0034
  "four-question" framing (rental history, equipment performance, recovery,
  revenue). `client/src/pages/Reports.jsx` is in the dirty working tree and the
  parallel UI session is relabeling the recovery tabs; exact tab labels are owned
  by that session and were not chased here.
- **Maintenance rows (s25 Maintenance Log Creation / Status Tracking) and the ERD
  Maintenance_Logs box.** Held per the maintenance carve-out — already reflect the
  shipped six-stage pipeline + estimated/actual cost; re-verify after the parallel
  maintenance-page session lands.
- **erd.svg / erd.png.** Still stale (missing `Maintenance_Events`); regeneration
  from `erd.mmd` via mermaid.live remains a manual step (see ch2/README §3).
