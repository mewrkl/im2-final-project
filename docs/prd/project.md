# PRD — Photography Equipment Rental Management System (IM2 / CIS1204)

**Source:** IM1 proposal `CIS1204 FINALS.pdf` (44 pp.), reconciled with the project stack spec.
**Status:** Draft for review. Schema is live (13 tables — 11 graded domain + 2 supplemental:
`Settings`, `sessions`); schema deltas #1–#14 are **applied**; architecture is documented in
`docs/architecture/structure.md` + `docs/adr/`; backend/frontend not yet built.

> **How to read this doc.** Everything not tagged is taken directly from the proposal.
> Inferences are tagged **[Assumption]**. Points the proposal left open that were
> decided by the product owner are tagged **[Decided]**. A consolidated register of
> both is in the Appendix.

---

## 1. Problem

Philippine photography-equipment rental shops (single-location SMEs) still run on
handwritten logbooks, paper contracts, and unstructured spreadsheets. This causes:

- **Entry errors and lost records** — no single source of truth for transactions.
- **Double-booking of serialized units** — no reliable per-unit availability, so two
  customers can be promised the same physical body/lens.
- **Deposit disputes** — security deposits (held to cover damage or late return) are
  tracked informally, causing disagreements over refund eligibility and amounts.
- **No asset lifecycle history** — impossible to tell which individual unit was damaged,
  how often a unit has rented, or its maintenance/repair history.

Commercial rental software (e.g. Current RMS, EZRentOut) solves this but is
subscription-based, expensive, closed/vendor-controlled, and inaccessible at the
schema level — impractical for small PH shops. The gap: **no accessible, locally
deployable, transparently normalized relational system** exists for this domain.

**This system** closes that gap with a locally deployable, referential-integrity-enforced,
3NF relational database (the graded core) plus a thin web application that automates the
rental lifecycle, deposit resolution, damage, maintenance, penalties, and reporting — with
no ongoing license cost.

---

## 2. Users

Three roles. Two are authenticated system users; one is an indirect data subject.

| Role | Access | Responsibilities |
|---|---|---|
| **Rental Shop Staff** (`Staff`) | Operational modules only. **Cannot** access admin reports, user management, or system configuration. | Customer registration/lookup/updates; equipment checkout (multi-item); return processing + condition inspection; deposit recording & resolution; damage assessment; late-penalty logging; maintenance logging. |
| **Shop Owner / Administrator** (`Administrator`) | Full access — all staff functions **plus** admin-only. | Everything staff can do, **plus**: generate all reports, monitor outstanding deposits, review utilization, manage staff accounts, edit system configuration (e.g. penalty rate). |
| **Photography Customers** (indirect) | **No login.** Data subjects only. | Their profiles, rental histories, and deposit statuses are stored/managed by staff. A customer-facing portal is explicitly a *future* release. |

**[Assumption]** RBAC roles map to `Staff_Users.role ENUM('Staff','Administrator')` — the
proposal names exactly these two login roles.

---

## 3. Goals

Ordered as in the proposal's Main + Specific Objectives.

1. **Serialized inventory.** Track every individual equipment unit by a unique serial
   number, with brand, model, category, daily rate, deposit amount (per-unit security
   deposit) **[Decided, D7]**, condition, and availability status. Staff can verify any
   specific asset at any time.
2. **Categorized catalog.** Organize/browse rentable equipment by category (Camera
   Bodies, Lenses, Lighting, Tripods, Accessories).
3. **Verified customers.** Maintain accountable customer profiles (name, contact, gov-ID
   type, account status) with unique IDs to prevent duplicates. **[Decided, D10]** Account
   status is backed by `Customers.is_active`.
4. **Rental lifecycle automation.** Header + line-item model supporting multi-item orders;
   capture checkout/expected/actual return dates and processing staff; auto-flag overdue
   rentals; compute rental duration and totals.
5. **Structured deposit accountability.** Record security deposit per rental; resolve to
   Held / Full Refund / Partial Refund / Forfeited with refund amount, resolution date,
   and notes.
6. **Damage assessment.** Document damage on return (severity, description, repair cost,
   deposit deduction), and allow a damage record to spawn a maintenance log.
7. **Maintenance tracking.** Log preventive/corrective/cleaning/calibration events with
   type, an estimated cost and a separately-recorded actual cost, dates, and a
   seven-stage status pipeline (`Scheduled -> Diagnosing -> Awaiting Parts -> In
   Progress -> Testing -> Completed`, plus an off-pipeline terminal `Cancelled`).
   Opening a log **gates** unit availability — refused (409) against a *Rented Out*
   or *Retired* unit — and auto-sets an eligible unit to *Under Maintenance*; reaching
   either terminal stage **refcounts** the revert to *Available* so a unit is only
   freed once every log against it is closed. Every stage change (and the log's
   creation) is recorded as an audit event: from-stage, to-stage, note, actor, time.
   **[ADR-0024, ADR-0025, ADR-0026]**
8. **Late-penalty management.** Compute `days_overdue × configurable daily rate`; track
   penalty resolution.
9. **RBAC & security.** Role-based access; enforce business rules server-side.
10. **3NF + referential integrity.** All 11 domain tables in 3NF (the supplemental `Settings`
    and `sessions` tables sit outside the graded domain set), no partial/transitive
    dependencies, FK constraints across every child table, unique non-null serials.
11. **Structured reporting.** Produce the 5 named operational reports (§6.9) within one
    system cycle.

---

## 4. Non-Goals

Explicitly out of scope for the **initial release** (from the proposal's Subsequent
Releases + Limitations & Exclusions):

- **Customer-facing portal** — customers cannot self-serve, reserve, or view status.
- **Online scheduling or payment** — no live financial transactions; deposit and rental-fee
  records are **ledger entries only**, not real money movement.
- **Automated overdue SMS/email alerts.**
- **Multi-branch / multi-location** inventory or inter-branch transfers — single location only.
- **Third-party payment-gateway integration.**
- **Predictive-maintenance analytics.**
- **Barcode-scanner staff app** (native mobile app for scanning).
- **Computer-vision / automated condition diagnostics** — inspection is manual only.
- **Offline operation / offline sync** — continuous internet is required.
- **Integration with external e-commerce, accounting software, or social-media booking channels.**
- **[Decided, revised — see D4]** **Dedicated printer/hardware integration** — out of scope.
  Printing goes through the browser's own print dialog only; nothing talks to a printer
  driver or a receipt/label printer directly. (The proposal's hardware section raised printer
  integration; the functional requirements never called for it.)
- **[Decided, D6]** **Partial returns** — not a v1 feature. A rental's items are returned
  together, in one transaction; per-line `returned_at` gets the same timestamp, though per-line
  condition is still recorded individually.

**Reservation workflow is not in v1.** **[Assumption]** The `Rentals.status` enum currently
includes `Reserved` and `Cancelled`; these remain inert values with no supporting workflow
until a future release.

---

## 5. Full Feature List

Organized by the 10 domain modules. Each feature traces to a proposal functional
requirement (FR table) or objective.

### 5.1 Customer Management (`Customers`)
- **Registration** — create a customer profile: full name, contact number, email,
  government-ID **type**, and masked government-ID (last 4 only — see [Decided] below).
  System assigns a unique `customer_id`.
- **Profile retrieval** — search existing customers by name, contact number, or gov-ID
  reference to verify identity before any rental.
- **Profile updates** — authorized staff update contact/identification details when changes
  are reported, keeping records current.
- **Account status** — `is_active` flag (default active); staff can deactivate a customer
  profile. **[Decided, D10]** Inactive customers are blocked from checkout.
- **[Decided, revised 2026-07-07] Gov-ID storage = masked (last 4) + keyed hash.** Store
  `gov_id_type`, the last 4 digits, and a **keyed HMAC-SHA-256 of the full number** (for
  duplicate detection and lookup); the raw number is processed in-flight only (accepted in
  the request, normalized, hashed) and is never persisted or logged. This is the
  PCI-DSS last-4-plus-token pattern applied to gov-IDs, still satisfying RA 10173
  data-minimization intent — and remains a deliberate, documented deviation from the
  proposal's "store the number, encrypted at rest" wording.

### 5.2 Equipment Categories (`Equipment_Categories`)
- Create/manage categories (Camera Bodies, Lenses, Lighting Equipment, Tripods,
  Accessories); each may carry a default daily rate. Items browsable by category.

### 5.3 Inventory (`Inventory`)
- **Serialized tracking** — each physical unit has a unique, non-null serial number; record
  brand, model, category, daily rate, deposit amount, replacement cost, condition notes,
  acquired date.
  **[Decided, D7 — amended]** `deposit_amount` is the per-unit security deposit and
  `replacement_cost` is what the shop pays to replace the unit. They are different
  numbers: a deposit is what a customer will plausibly hand over, not what the gear is
  worth. Damage/loss charges land in `Damage_Assessments.charge_to_customer`; on a
  priced unit that figure is computed server-side as a fixed percentage of
  `replacement_cost` per severity tier (ADR-0019), and only an Administrator may
  override it — a unit with no `replacement_cost` on file still takes a manual charge.
  (D7 originally concluded that no replacement column was needed — see D11; ADR-0019
  later made the charge computed rather than merely anchored/pre-filled.)
- **Availability status** — `Available / Rented Out / Under Maintenance / Retired`. System
  **auto-sets** to *Rented Out* on checkout and reverts to *Available* on confirmed return.
  Staff can manually flag **Retired** only — a unit enters *Under Maintenance* solely by
  having a maintenance log booked against it (§5.8); manual staff flagging to *Under
  Maintenance* was removed.
- **Condition logging** — record physical condition at checkout and return; condition
  changes update the unit's stored condition.

### 5.4 Rentals — header (`Rentals`)
- **Checkout processing** — create a rental capturing `customer_id`, `staff_id`, checkout
  date, expected return date; one or more line items attached.
- **Business rule:** block checkout of units not *Available* (i.e. *Rented Out*, *Under
  Maintenance*, or *Retired*).
- **[Decided, D10]** **Business rule:** block checkout for an inactive customer
  (`Customers.is_active = 0`).
- **[Decided, D5]** **Overdue semantics.** `Overdue` is a *while-out* state: the rental is
  still out (not yet returned) and past `expected_return_date` — the system flips a rental to
  `Overdue` on read/daily check, not at return time. **On return, the status always becomes
  `Returned`, regardless of lateness**; lateness itself is permanently recorded via a
  `Late_Penalties` row, not by leaving the rental in an `Overdue` terminal state.
- **Return processing** — record actual return date; system computes rental duration per
  line; status becomes `Returned`.
- **Overdue view** — list all rentals where expected return has passed but actual return is
  still NULL, for staff follow-up.
- **[Decided, D8]** **Billing rule.** Charges are based on **expected duration** —
  `rental_date` → `expected_return_date`, minimum 1 day — so each line's subtotal and the
  rental total are fully known and stored **at checkout**, not at return. Late days are never
  double-charged into the rental total; they are monetized exclusively through the late
  penalty (§5.9).
- **Rental history queries** — retrieve full rental history for any customer or any unit
  (all dates, statuses, deposits).
- **Multi-step-writes** wrapped in a single transaction (rental + items + deposit).

### 5.5 Rental Items — lines (`Rental_Items`)
- **Multi-item support** — a single rental holds multiple units, each a separate line with
  its own inventory link, checkout/return condition, daily-rate snapshot, and line subtotal.
- **[Decided, D9]** **Checkout condition snapshot** — each line records `checkout_condition`
  at checkout time (schema column live), in addition to condition recorded at return.
- **[Decided, D8]** `line_subtotal` = expected-duration days (`rental_date` →
  `expected_return_date`, minimum 1 day) × the line's snapshot `daily_rate`, **set at
  checkout**, not at return.
- **One unit per rental** — the same inventory unit cannot appear twice on one rental
  (enforced by a `UNIQUE(rental_id, inventory_id)` DB constraint).

### 5.6 Deposits (`Deposits`) — 1:1 with a rental
- **Recording** — create a deposit linked to the rental at checkout, status defaulted to
  *Held*.
- **[Decided, D7]** **Deposit amount rule** — auto-computed as the sum of the rented units'
  `deposit_amount`s, **staff-overridable at checkout**.
- **Resolution** — once the rental is **closed out** (Returned or Cancelled — **[Decided,
  D13]**), set to *Full Refund* (on-time, original condition), *Partial Refund* (minor
  damage or late), or *Forfeited* (significant damage or non-return); record refund amount,
  resolution date, resolution notes.
- **[Assumption, A7]** `refund_amount` is **staff-entered**, with a server-computed
  *suggestion* of `deposit.amount − penalty − damage charges` shown alongside it.
- **Charges must be honoured** — a *Full Refund* is rejected while a penalty or damage
  charge stands, and a deposit cannot be settled while any `Lost` line has no assessment
  saying what the loss cost. A forfeit with no recorded basis is precisely the deposit
  dispute this system exists to prevent.
- **[Decided, D12] Balance owed beyond the deposit** — when penalty + damage charges
  exceed the deposit, the refund floors at 0 and the remainder is recorded as
  `uncovered_amount` with status *Outstanding*, snapshotted at resolution from the refund
  staff actually chose. Staff later mark it *Paid* or *Written Off*. Collection itself is
  outside the system (§4 — these are ledger entries, not real money movement), but what is
  owed is no longer lost.
- **Payment method + reference** — every money movement on a deposit records its
  method (`ENUM('Cash','GCash')`) and an optional reference number:
  `collection_method`/`reference_no` at checkout (money in),
  `refund_method`/`refund_reference_no` at resolution (money out), and
  `balance_method`/`balance_reference_no` when an uncovered balance is later paid.
  The reference number is required server-side whenever the paired method is `GCash`.
- **Held/unresolved-deposit report** — list all deposits still *Held* so the admin can
  monitor current financial liability.

### 5.7 Damage Assessments (`Damage_Assessments`) — attaches to a returned line
- **Documentation** — on identifying damage during return inspection, create an assessment:
  severity, description, estimated repair cost, the customer charge (`charge_to_customer`
  — computed server-side from `replacement_cost` per severity tier on a priced unit, ADR-0019,
  not staff-entered; manual only when the unit has no `replacement_cost`), and assessing staff.
- **Damage → maintenance linkage** — an assessment may trigger creation of a corresponding
  maintenance log for the damaged unit.

### 5.8 Maintenance Logs (`Maintenance_Logs`) — on an inventory unit
- **Log creation** — record maintenance for any unit: type (Preventive / Corrective /
  Cleaning / Calibration), description, dates, an optional `estimated_cost`, status. May
  be spawned by a damage assessment (nullable link), which now lets the assessor **choose
  the type** (defaults to Corrective) rather than always filing it as a repair; the
  assessment's `repair_cost` becomes the spawned log's `estimated_cost`.
- **[Decided] Gated creation.** A log may only be opened against a unit that is currently
  *Available* or already *Under Maintenance*. A *Rented Out* or *Retired* unit is refused
  (409) — a unit must be returned, or reinstated from Retired, before it can be logged.
- **Seven-stage pipeline, forward-only, skip-ahead legal.**
  `Scheduled -> Diagnosing -> Awaiting Parts -> In Progress -> Testing -> Completed`, plus a
  terminal `Cancelled` that sits **off** the pipeline (reachable from any open stage,
  requires a reason note). Skipping stages is legal — a Cleaning job has no diagnose or
  parts phase, so `Scheduled -> Completed` in one move is allowed. Moving backwards, or out
  of either terminal stage, is never legal.
- **Auto-set / refcounted revert.** Opening an eligible log **auto-sets** the unit to *Under
  Maintenance*. **Both** terminal stages (*Completed* and *Cancelled*) release the unit, but
  the revert is **refcounted**: it only fires when no other open log remains against that
  unit. Two open logs on one unit means completing the first leaves it *Under Maintenance*;
  closing the last one frees it.
- **Cost — two fields, not one.** `estimated_cost` (nullable; NULL means "not yet quoted",
  distinct from a genuine `0.00`) is set at creation or left blank. `actual_cost` is
  nullable until the job reaches *Completed*, at which point it is **required** — a
  completed job with no recorded cost cannot exist. Cost is always a manual staff entry;
  there is no rate card or formula to derive it from.
- **Audit trail (`Maintenance_Events`)** — an append-only child table recording every stage
  change plus a creation event: `from_stage` (NULL on creation), `to_stage`, `note`,
  `recorded_by` (the acting staff member), `recorded_at`. This is what makes a job's
  history legible — not just where it is now, but how it got there and who moved it.
  **[ADR-0024, ADR-0025, ADR-0026]**

### 5.9 Late Penalties (`Late_Penalties`) — attaches to an overdue rental
- **Calculation** — on late return, compute `days_overdue × configurable daily penalty
  rate = total penalty`. (`penalty_amount` is a stored generated column.)
- **[Decided] Resolution model = `status` + `resolution_method`.**
  - `status` lifecycle: **Pending → Resolved / Waived**.
  - `resolution_method` (nullable): **Deposit Deduction** or **Separate Payment**.
  - This normalizes the proposal's flat list ("Deducted from Deposit / Paid Separately /
    Waived") into a clean lifecycle + method split (keeps 3NF, the graded core).
  - **Schema delta APPLIED:** `Late_Penalties.status ENUM('Pending','Resolved','Waived')` and
    `resolution_method ENUM('Deposit Deduction','Separate Payment') NULL` are live in
    `db/schema.sql`.

### 5.10 Staff Users & Auth (`Staff_Users`)
- **Accounts & RBAC** — admin creates/updates/deactivates staff accounts and assigns roles
  (`Staff` / `Administrator`).
- **Authentication** — session-based login; passwords bcrypt-hashed (cost ≥10). **[Assumption]**
  httpOnly + sameSite session cookie; `secure` in prod; no account-lockout policy in v1
  (not specified by the proposal).
- **Session storage** — sessions persist in the supplemental `sessions` table (non-graded,
  alongside `Settings`), defined in `db/schema.sql` rather than auto-created by the store
  library (ADR-0003).
- **RBAC enforcement** — staff are restricted from admin reports, user management, and
  configuration, enforced server-side.

### 5.11 System Configuration (`Settings`) — **[Decided]** new table
- **Admin-editable configuration** holding the **daily penalty rate** (and a home for future
  configurable values). Chosen because the proposal explicitly ties configuration to the
  Administrator role ("penalty per day would be configurable").
- **Schema delta APPLIED:** the minimal `Settings` table (single-row/key-value) is live in
  `db/schema.sql`. **Note:** this is a **supplemental** table beyond the 11 graded domain
  tables (as is the `sessions` store table, ADR-0003) — kept intentionally minimal and
  outside the 3NF-graded domain set.

### 5.12 Reporting & Administration (admin-only)
The 5 named reports (kept as SQL query files in `/db/queries/`):
1. **Rental History Report** — all rentals in a date range, filterable by category / unit /
   customer; shows duration, return status, associated deposit resolution.
2. **Equipment Utilization Report** — rental frequency per unit and per category.
3. **Deposit Summary Report** — financial summary of held / refunded / forfeited deposits
   in a period.
4. **Maintenance Cost Report** — cumulative **actual cost**, summed over **Completed**
   logs only, per unit repaired and per category in a period. An open job's
   `estimated_cost` is a forecast, not money spent, so it is excluded — this is a spend
   report.
5. **Penalty Collection Report** — penalties assessed / deducted / paid / waived in a period.

Plus **User Account Management** (admin) and the two operational views (overdue rentals §5.4,
held deposits §5.6).

---

## 6. Acceptance Criteria

Written as verifiable checks. **DB criteria are the graded core.**

### Database (must-pass)
- [ ] All 11 domain tables exist and are in **3NF** — no partial or transitive dependencies.
- [ ] **Every** child table has explicit FK constraints; `ON DELETE`/`ON UPDATE` chosen
      deliberately (composition → `CASCADE`; financial records → `RESTRICT`; optional links →
      `SET NULL`).
- [ ] `Inventory.serial_number` is **UNIQUE, NOT NULL**.
- [ ] Enumerated fields constrained by `ENUM`/`CHECK`: deposit status, availability,
      maintenance type, damage severity, penalty status + resolution method.
- [ ] All money = `DECIMAL(10,2)`; dates = `DATE`/`DATETIME`; each table has an
      `AUTO_INCREMENT <entity>_id` surrogate PK.
- [ ] Schema in `/db/schema.sql` is idempotent/re-runnable; documented in
      `/db/data-dictionary.md`.
- [x] **Schema deltas applied** (from §5.9, §5.11): `Late_Penalties` status/resolution_method
      change; `Settings` table added.
- [ ] Inserting a `Rentals` row with a non-existent `customer_id` or a `Rental_Items` row with
      a non-existent `inventory_id` **fails**. A `Deposits` row cannot exist without a valid
      `rental_id`.
- [ ] Each of the 5 report queries returns sane results against seed data.

### Business logic (server-side, must-pass)
- [ ] Checkout of a unit not *Available* is **blocked**.
- [ ] On checkout, unit availability flips to *Rented Out*; on confirmed return, back to
      *Available*.
- [ ] **[D5]** `Overdue` is a while-out state (system-flipped when still out past
      `expected_return_date`); on return the status always becomes **Returned**, and lateness
      is recorded via `Late_Penalties`, not by staying in `Overdue`.
- [ ] Opening a maintenance log against a *Rented Out* or *Retired* unit is **blocked**
      (409); against an *Available* or already *Under Maintenance* unit it **auto-sets**
      the unit to *Under Maintenance*.
- [ ] Reaching a terminal stage (*Completed* or *Cancelled*) reverts the unit to
      *Available* **only when no other open log remains against it** (refcounted revert).
- [ ] Late penalty = `days_overdue × daily_penalty_rate`, with the rate read from the
      Settings table (admin-editable).
- [ ] A rental + its items + its deposit are written in a **single transaction** (all-or-nothing).
- [ ] Deposit resolves to exactly one of Held / Full Refund / Partial Refund / Forfeited.
- [ ] A damage assessment can spawn a linked maintenance log.
- [ ] **[D10]** Checkout is blocked for an inactive customer (`Customers.is_active = 0`).
- [ ] **[D8]** `line_subtotal` and the rental total are computed **at checkout**, from expected
      duration (`rental_date` → `expected_return_date`, minimum 1 day) — not at return.
- [ ] **[D7]** Deposit amount is auto-summed from the rented units' `deposit_amount`s and is
      staff-overridable at checkout.
- [ ] **[D6]** A rental's items are returned together, in one transaction — no partial returns.

### Security & privacy (must-pass)
- [ ] Passwords bcrypt-hashed (cost ≥10); never stored or logged in plaintext.
- [ ] RBAC blocks `Staff` from admin reports, user management, and configuration routes.
- [ ] Government-ID stored **masked** (type + last 4); full number never persisted or logged.
- [ ] API returns proper HTTP status + JSON `{ error }`; no SQL/stack traces leaked; gov-ID
      numbers and password hashes never logged.
- [ ] All SQL parameterized (`?` placeholders); no user input concatenated into SQL.

### UX (should-pass)
- [ ] Core workflows (checkout, return, deposit resolution) complete in **≤5 steps**.
- [ ] English throughout; consistent Tailwind token set across the 10 modules.

### Non-functional (targets — documented, not all v1-verifiable)
- [ ] **[Assumption]** Search (customer / availability / rental) returns < 3 s under normal
      load; reports < 10 s for datasets up to ~5 years.
- [ ] **[Assumption/documented only]** 99.5% uptime and automated daily backups are stated
      targets; realistically out of scope to implement/verify for a local single-machine
      coursework deploy — noted, not built, unless the course requires otherwise.

---

## Appendix — Assumptions & Decisions Register

### Resolved decisions (product owner)
| # | Decision | Choice | Rationale |
|---|---|---|---|
| D1 | Gov-ID storage | **Masked (last 4) + keyed HMAC-SHA-256 hash** (revised 2026-07-07) | Raw number in-flight only, never persisted/logged; hash (server-internal) enables duplicate detection + full-number search. RA 10173 data-minimization; documented deviation from proposal's "encrypt full number." |
| D2 | Late-penalty model | **`status` + `resolution_method`** | Normalizes proposal's flat list; preserves 3NF. Schema delta **applied**. |
| D3 | Penalty-rate config | **Settings table (admin-editable)** | Proposal ties config to the admin role. Adds an 11th table overall, supplemental to the (then-)10 graded domain tables. Schema delta **applied**. *(The domain count has since grown to 11 — see ADR-0025.)* |
| D4 | Receipt/agreement printing | **Reversed — built on browser print; no printer integration** (revised 2026-07-15) | Originally deferred as absent from the functional requirements. Reversed: staff need a document to hand the customer at checkout and at return. Built as a printable rental receipt (shop header, line items, and once settled the deposit/penalty/damage reconciliation), printable QR labels for inventory units, and printable versions of the five reports (shop header, report name, the filter range it was run under, generated-on date; charts are screen-only, replaced on paper by the same rollup figures as tables). All three go through the browser's own print dialog on a shared print stylesheet — the fallback this decision had already named as available — so no printer driver or printing library was added. The no-hardware-integration half of the deferral stands (see Non-Goals). |
| D5 | `Rentals.status = 'Overdue'` meaning | **While-out state** | Overdue = still out past `expected_return_date` (system-flipped). On return, status always becomes `Returned`; lateness is recorded via `Late_Penalties`. |
| D6 | Partial returns | **Not in v1** | A rental's items are returned together, in one transaction; per-line `returned_at` shares a timestamp, per-line condition still recorded individually. |
| D7 | Deposit amount / "replacement value" | **`Inventory.deposit_amount` is the per-unit deposit** *(amended by D11, ADR-0019)* | "Replacement value" was a naming error. Rental deposit = sum of rented units' `deposit_amount`s, staff-overridable at checkout. Lost/Total-Loss charges were staff-entered in `Damage_Assessments.charge_to_customer`. **Amended:** the separation of deposit from replacement value stands, but D7's further conclusion that no replacement column was needed did not — see D11; and the charge is no longer staff-entered on a priced unit — ADR-0019 made it computed from `replacement_cost`. |
| D8 | Billing day count | **Expected duration, minimum 1 day** | `line_subtotal` = (`rental_date` → `expected_return_date`, min 1 day) × snapshot `daily_rate`, set **at checkout**. Late days monetized only via the late penalty — no double-charging. |
| D9 | Per-line checkout condition | **Add `Rental_Items.checkout_condition`** | Schema delta **applied** — each line snapshots the condition it left in, for dispute evidence. |
| D10 | Customer account status | **Add `Customers.is_active` (default 1)** | Schema delta **applied**, plus business rule: block checkout for inactive customers. |
| D11 | Anchoring the Lost/Total-Loss charge | **Add `Inventory.replacement_cost`** *(amends D7; behaviour later superseded by ADR-0019)* | D7 was right that a deposit is not a replacement value, but wrong that the column was therefore unnecessary: a staff-typed loss charge had nothing to anchor to, so "where did ₱50,000 come from?" had no answer on record. The assessment's `charge_to_customer` remains the snapshot (ADR-0007), so no second snapshot column is needed. **Superseded in behaviour by ADR-0019:** D11 originally only *pre-filled* `charge_to_customer` and left it staff-overridable ("never auto-charged"); ADR-0019 changed that — on a priced unit the charge is now *computed* from `replacement_cost` (a fixed percentage per severity tier), staff cannot override it, and only an Administrator may. Schema delta **applied**. |
| D12 | Balance owed beyond the deposit | **Add `Deposits.uncovered_amount` + `uncovered_status`** | A loss can cost more than the deposit held. The shortfall was computed and shown but never stored, so the money owed vanished on resolution. Recorded on the Deposits row — already the settlement record and 1:1 with the rental — rather than in a new receivable table, keeping the domain table count unchanged at the time (10; a later, unrelated decision — ADR-0025 — added Maintenance_Events as an 11th). Give-up: no partial payments, one shortfall per rental. Schema delta **applied**. See the ADR on customer liability beyond the deposit. |
| D13 | Settling a deposit on a rental still out | **Rental must be closed out first (Returned/Cancelled)** | Reverses the earlier allowance of Forfeiting an `Overdue` rental's deposit. That path was a dead end: units stayed `Rented Out` forever and no assessment could be filed on an unreturned line, so the shop kept the money with no record of what was lost. A customer who never returns is now closed out through the return flow with the missing units marked `Lost`. |

### Assumptions (proceeding unless corrected)
- **A1 — Stack.** Follow the project stack spec (Node.js + Express + `mysql2/promise` + React/Vite/Tailwind,
  `express-session` + bcrypt), which is declared authoritative and **overrides** the proposal's
  PHP 8.3 / MySQLi-PDO / MVC / plain-HTML+Tailwind stack.
- **A2 — Reservation states.** `Rentals.status` keeps `Reserved`/`Cancelled` as inert enum
  values; no reservation/cancellation workflow in v1.
- **A3 — Barcode/QR scanner.** Treated as a plain keyboard-wedge into serial-number text
  inputs; no dedicated scanner code (hardware optional).
- **A4 — Auth hardening.** bcrypt cost ≥10, httpOnly + sameSite session, `secure` in prod; no
  lockout/2FA in v1 (unspecified by the proposal).
- **A5 — Backups/uptime NFRs.** Documented as targets only; not implemented/verified for a
  local coursework deployment.
- **A6 — Minimum billing day.** Same-day expected returns (rental_date = expected_return_date)
  bill a minimum of 1 day, per D8.
- **A7 — Refund amount entry.** `refund_amount` is staff-entered; the server shows a computed
  *suggestion* of `deposit.amount − penalty − damage charges` alongside it, keeping a human
  accountable while the math stays visible. *(Refined 2026-07-07, owner-approved: staff enters
  the amount only for **Partial Refund** — Full Refund and Forfeited derive it (= amount /
  = 0.00), since those statuses define their amount and a contradicting entry would only
  create inconsistent rows.)*

### Schema deltas — applied history
1. **APPLIED.** `Late_Penalties.status` → `ENUM('Pending','Resolved','Waived')`; added
   `resolution_method ENUM('Deposit Deduction','Separate Payment') NULL`. *(D2)*
2. **APPLIED.** Added minimal admin-editable `Settings` table for the daily penalty rate.
   *(D3)*
3. **APPLIED.** Added `Rental_Items.checkout_condition`, per-line snapshot of condition at
   checkout. *(D9)*
4. **APPLIED.** Added `Customers.is_active TINYINT(1) NOT NULL DEFAULT 1`. *(D10)*
5. **APPLIED.** `Deposits.method` changed from free-text `VARCHAR` to `ENUM('Cash','GCash')`.
   *(D7 consistency — enumerated fields must be constrained)*
6. **APPLIED.** Added `UNIQUE(rental_id, inventory_id)` on `Rental_Items` (`uq_items_rental_unit`)
   — the same physical unit cannot appear twice on one rental. *(D6/D8 consistency)*
7. **APPLIED.** `fk_damage_item` (`Damage_Assessments` → `Rental_Items`) changed from
   `CASCADE` to `ON DELETE RESTRICT`, consistent with `Deposits` and `Late_Penalties` — damage
   charges are financial records and must not be silently deleted with the parent rental
   (whose delete would otherwise cascade through its lines).
8. **APPLIED.** Added the supplemental `sessions` table (2nd non-graded table, alongside
   `Settings`) for the MySQL-backed session store; owned by `schema.sql` with the store
   library's auto-creation disabled. *(ADR-0003)*
9. **APPLIED.** Tightened `chk_penalty_days` to `days_overdue >= 1` — a penalty row exists
   only for a genuinely late return, so `penalty_amount` is guaranteed positive. *(ADR-0007)*
10. **APPLIED.** Added `idx_customers_phone` — backs the §5.1 phone-lookup workflow.
11. **APPLIED, amends delta #5.** `Deposits.method` (delta #5's single collection-or-refund
    column) split into `collection_method` (renamed from `method`, checkout-only) plus new
    `refund_method` and `refund_reference_no` (resolution-only). Delta #5 correctly enumerated
    the column but did not anticipate that `resolve()` reused it to mean the refund method,
    overwriting the collection fact it was paired with `reference_no` against — see ADR-0020.
12. **APPLIED.** `Maintenance_Logs.status` expanded from `('Scheduled','In Progress',
    'Completed')` to `('Scheduled','Diagnosing','Awaiting Parts','In Progress','Testing',
    'Completed','Cancelled')` — additive, no data migration. Declaration order is
    load-bearing (terminals declared last — see ADR-0024).
13. **APPLIED.** `Maintenance_Logs.cost` (single `NOT NULL DEFAULT 0.00`) replaced by two
    nullable columns, `estimated_cost` and `actual_cost`, plus `chk_maint_actual_on_complete
    CHECK (status <> 'Completed' OR actual_cost IS NOT NULL)`. *(ADR-0026)*
14. **APPLIED.** Added the `Maintenance_Events` table (`event_id`, `maintenance_id`,
    `from_stage`, `to_stage`, `note`, `recorded_by`, `recorded_at`) — an append-only child
    of `Maintenance_Logs`, `ON DELETE CASCADE` (a documented exception to the RESTRICT/SET
    NULL policy, since an audit row has no meaning apart from its parent). **This makes the
    graded domain set 11 tables, not 10.** *(ADR-0025)*
15. **APPLIED.** Added the D12 shortfall columns on `Deposits`: `uncovered_amount
    DECIMAL(10,2) NULL` and `uncovered_status ENUM('Outstanding','Paid','Written Off') NULL`,
    with `chk_deposit_uncovered CHECK (uncovered_amount IS NULL OR uncovered_amount > 0)` and
    `chk_deposit_uncovered_pair CHECK ((uncovered_amount IS NULL) = (uncovered_status IS
    NULL))` — records the balance a customer still owes when penalty + damage exceed the
    deposit; the refund itself never goes negative (`chk_deposit_refund`). *(D12 / ADR-0012)*
16. **APPLIED.** Added money-in payment references: `Deposits.reference_no VARCHAR(50) NULL`
    (payment reference for the checkout deposit; pairs with `collection_method`) and, on
    `Late_Penalties`, `payment_method ENUM('Cash','GCash') NULL` + `reference_no VARCHAR(50)
    NULL` (set only when `resolution_method = 'Separate Payment'`). A reference number is
    required server-side whenever its paired method is `GCash`.
17. **APPLIED.** Added the balance-settlement columns on `Deposits`: `balance_method
    ENUM('Cash','GCash') NULL` + `balance_reference_no VARCHAR(50) NULL`, set only when
    `uncovered_status` moves to `Paid`; reference required server-side when `balance_method =
    'GCash'`. *(D12 / ADR-0012 follow-on)*
18. **APPLIED — behavioural, no DDL.** `Damage_Assessments.charge_to_customer` on a priced
    unit is now *computed* server-side from `Inventory.replacement_cost` (a fixed percentage
    per severity tier: Minor 10 / Moderate 30 / Severe 60 / Total Loss 100), not staff-entered;
    a Staff-supplied charge is rejected (422) and only an Administrator may override via
    `charge_override` (stored back into the same column). Both columns already existed, so
    this is a behavioural change with no schema DDL — logged here for register completeness.
    *(ADR-0019; supersedes D11's "pre-fill / staff-overridable" behaviour)*
