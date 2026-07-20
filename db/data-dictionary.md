# Data Dictionary — Photography Equipment Rental Management System

Source of truth: `db/schema.sql`. 13 tables total — 11 graded 3NF domain tables plus
2 supplemental tables (`Settings` config, `sessions` session store), both explicitly
outside the graded domain set (PRD §5.11 / Appendix D3; ADR-0003). Order below
matches `schema.sql` creation order.

Conventions: money = `DECIMAL(10,2)`; every table has an `AUTO_INCREMENT`
surrogate PK named `<entity>_id`; enumerated states are constrained with `ENUM`;
numeric business fields carry a `CHECK (... >= 0)` guard.

---

## 1. Equipment_Categories
Lookup of the 5 equipment types (Camera Bodies, Lenses, Lighting Equipment,
Tripods, Accessories).

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| category_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| name | VARCHAR(100) | NO | — | UNIQUE (`uq_category_name`) | Category label |
| description | VARCHAR(255) | YES | NULL | — | Free-text description |
| default_daily_rate | DECIMAL(10,2) | NO | 0.00 | CHECK >= 0 | Suggested rate for new units in this category |
| deposit_percentage | DECIMAL(5,2) | YES | NULL | CHECK NULL or (0-100) | ADR-0013: this category's deposit rate, as a % of a unit's `replacement_cost`. NULL inherits the house rate in `Settings.deposit_percentage` |
| created_at | DATETIME | NO | CURRENT_TIMESTAMP | — | Row creation timestamp |

---

## 2. Inventory
One row per physical, serialized equipment unit — the core asset ledger.

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| inventory_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| category_id | INT | NO | — | FK → Equipment_Categories, `ON DELETE RESTRICT ON UPDATE CASCADE` | A category cannot be deleted while units reference it |
| serial_number | VARCHAR(100) | NO | — | UNIQUE (`uq_inventory_serial`), NOT NULL | Physical serial; prevents double-tracking the same unit |
| model | VARCHAR(150) | NO | — | — | Model name |
| brand | VARCHAR(100) | YES | NULL | — | Manufacturer |
| daily_rate | DECIMAL(10,2) | NO | 0.00 | CHECK >= 0 (`chk_inventory_rate`) | Per-day rental rate for this specific unit |
| replacement_cost | DECIMAL(10,2) | NO | 0.00 | CHECK >= 0 (`chk_inventory_replacement`) | What the shop pays to put this unit back on the shelf (D7, amended). Multiplied by the severity tier percentage (Minor 10 / Moderate 30 / Severe 60 / Total Loss 100, ADR-0019) to compute `Damage_Assessments.charge_to_customer` server-side inside the assessment transaction. Also the base for the derived `deposit_amount` (ADR-0013, see below) — a deposit is what a customer will plausibly hand over, not what the gear is worth, which is exactly why a loss can outrun it. **Required and strictly > 0 on every create/edit (ADR-0035):** because the deposit and both liability charges derive from it, a 0 would silently rent an uninsured unit; the guard lives in the controller (`positiveMoney`), not a CHECK, so the `DEFAULT 0.00` only survives on pre-ADR-0035 legacy/seed rows |
| availability | ENUM('Available','Rented Out','Under Maintenance','Retired') | NO | 'Available' | — | Auto-flipped by checkout/return/maintenance business rules; a Lost line or a Total Loss assessment retires the unit |
| condition_notes | VARCHAR(255) | YES | NULL | — | Current stored condition summary |
| acquired_date | DATE | YES | NULL | CHECK >= '1900-01-01' (`chk_inventory_acquired`), NULL allowed | Date unit entered inventory. The real "not in the future" rule is enforced in `inventory.service.js`, not a CHECK — see note below |
| created_at / updated_at | DATETIME | NO | CURRENT_TIMESTAMP | `updated_at` auto-updates | Audit timestamps |

**FK rationale:** `ON DELETE RESTRICT` — deleting a category while units still
reference it would orphan financial/rental history; an admin must reassign or
retire units first.

**`deposit_amount` is not a stored column (ADR-0013):** it used to be, but is
now a query-time projection — `ROUND(replacement_cost x
COALESCE(Equipment_Categories.deposit_percentage,
Settings.deposit_percentage), 2)` — exposed under that same alias so existing
consumers are unaffected. This removed `chk_inventory_deposit` and the old
column entirely; a unit's deposit can no longer drift out of sync with its
`replacement_cost` or its category's rate.

**Why `acquired_date`'s future-date rule is not a CHECK constraint:** MySQL 8
rejects any non-deterministic function — `CURDATE()`, `NOW()`, etc. — inside a
CHECK expression. `CHECK (acquired_date <= CURDATE())` fails at `CREATE TABLE`
time with `ERROR 3814 (HY000): An expression of a check constraint
'chk_inventory_acquired' contains disallowed function: curdate.` (confirmed
empirically against a throwaway scratch database, MySQL 8.4.9). A CHECK is
evaluated once, at write time, against a snapshot the optimizer must be able
to treat as immutable within the statement — "today" fails that requirement
by definition. This is a deliberate split, not a workaround: the DB layer
keeps a deterministic sanity floor (`chk_inventory_acquired`, `>= '1900-01-01'`,
catches a fat-fingered 4-digit year such as `'1025-01-01'`), and the genuinely
time-relative "not in the future" rule lives in `inventory.service.js`'s
`rejectFutureAcquiredDate()`, which reads the DB server's own `CURDATE()` at
request time (ADR-0006 — no JS date math) and rejects with 400.

The client applies the same bound via the date input's `max` attribute and
blocks submit on it. That bound must be computed on the **local** calendar
(`todayIso()` in `client/src/lib/format.js`): a UTC-derived "today" lags PHT
by a day between 00:00 and 08:00 local, which would make the client refuse an
acquired date the server accepts. The service check remains the authoritative
one — the client bound exists so the picker greys out exactly what the server
would reject.

---

## 3. Customers
Rental customer profiles. Gov-ID stored **masked** per Decision D1 / RA 10173.

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| customer_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| first_name / last_name | VARCHAR(100) | NO | — | — | Name |
| phone | VARCHAR(30) | YES | NULL | — | Contact number |
| email | VARCHAR(150) | YES | NULL | — | Contact email |
| address | VARCHAR(255) | YES | NULL | — | Mailing/home address |
| gov_id_type | VARCHAR(40) | YES | NULL | — | e.g. "Driver's License", "Passport" |
| gov_id_last4 | CHAR(4) | YES | NULL | — | **Masked** ID — only the last 4 characters are ever persisted; the full number is never stored or logged (D1, RA 10173 data minimization) |
| gov_id_hash | CHAR(64) | YES | NULL | UNIQUE (`uq_customers_gov_hash`) | HMAC-SHA-256 (hex) of the normalized full gov-ID number, keyed with the server-only `GOV_ID_HASH_KEY` secret (a pepper — an unkeyed hash of a small structured ID space is brute-forceable). Server-internal only: never selected into any list/detail response. Powers duplicate-registration detection and full-number search. Nullable + unique — MySQL allows multiple NULLs in a unique index, so ID-less customers are unaffected. |
| is_active | TINYINT(1) | NO | 1 | — | D10: `is_active = 0` blocks new checkouts for this customer (enforced server-side) |
| created_at | DATETIME | NO | CURRENT_TIMESTAMP | — | Row creation timestamp |

---

## 4. Staff_Users
Authenticated system users (RBAC: Staff / Administrator).

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| staff_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| username | VARCHAR(50) | NO | — | UNIQUE (`uq_staff_username`) | Login identifier |
| password_hash | VARCHAR(255) | NO | — | — | bcrypt hash, cost ≥10; **never** plaintext, never logged |
| full_name | VARCHAR(150) | NO | — | — | Display name |
| role | ENUM('Staff','Administrator') | NO | 'Staff' | — | Drives RBAC gating on admin-only routes |
| is_active | TINYINT(1) | NO | 1 | — | Deactivated accounts cannot log in |
| created_at | DATETIME | NO | CURRENT_TIMESTAMP | — | Row creation timestamp |

---

## 5. Rentals
Header row — one customer, one processing staff member, one or more line items.

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| rental_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| customer_id | INT | NO | — | FK → Customers, `ON DELETE RESTRICT` | Preserves rental history if a customer record is contested |
| staff_id | INT | NO | — | FK → Staff_Users, `ON DELETE RESTRICT` | Preserves accountability trail for who processed the rental |
| rental_date | DATETIME | NO | CURRENT_TIMESTAMP | — | Checkout timestamp |
| expected_return_date | DATE | NO | — | CHECK >= DATE(rental_date) | Agreed return date; basis for billing (D8) and overdue detection (D5) |
| actual_return_date | DATETIME | YES | NULL | CHECK NULL or >= rental_date | Set when the rental is returned; NULL while still out |
| status | ENUM('Active','Returned','Overdue') | NO | 'Active' | — | Three values only: `Reserved`/`Cancelled` were removed by ADR-0023 because no workflow could produce them. `Overdue` is a **while-out** state (D5): system-flipped when still out past `expected_return_date`; on return status always becomes `Returned` regardless of lateness — lateness is recorded via `Late_Penalties`, not by staying `Overdue`. **Settlement is not stored here**: whether a returned rental is Unsettled / Balance owed / Completed is derived from its `Deposits` row (ADR-0022, `SETTLEMENT_CONDITIONS` in `server/src/db/rentals.js`) — storing it would duplicate deposit truth into this column. |
| total_amount | DECIMAL(10,2) | NO | 0.00 | CHECK >= 0 | **Frozen snapshot**: sum of `Rental_Items.line_subtotal`, computed and stored at checkout (D8) — never recomputed at return, so late days are never double-charged into the bill |
| notes | VARCHAR(255) | YES | NULL | — | Free-text notes |
| created_at | DATETIME | NO | CURRENT_TIMESTAMP | — | Row creation timestamp |

---

## 6. Rental_Items
Line items — one serialized unit per line; composition child of Rentals.

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| rental_item_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| rental_id | INT | NO | — | FK → Rentals, `ON DELETE CASCADE` | Lines are pure composition of the header — deleting a rental deletes its lines |
| inventory_id | INT | NO | — | FK → Inventory, `ON DELETE RESTRICT` | Preserves rental history against an inventory record |
| daily_rate | DECIMAL(10,2) | NO | — | CHECK >= 0 | **Rate snapshot** at checkout, independent of later `Inventory.daily_rate` changes |
| checkout_condition | VARCHAR(255) | YES | NULL | — | D9: condition snapshot recorded at checkout (dispute evidence) |
| returned_at | DATETIME | YES | NULL | — | D6: all lines on a rental share the same `returned_at` (no partial returns) |
| return_condition | ENUM('Good','Damaged','Lost') | YES | NULL | — | Condition recorded at return inspection |
| line_subtotal | DECIMAL(10,2) | NO | — | CHECK >= 0 | **Frozen snapshot** (D8): expected-duration days (`rental_date`→`expected_return_date`, minimum 1) × this line's `daily_rate`, computed and stored at checkout — deliberately not live-derived. NOT NULL enforces that every line is priced at checkout |
| — | — | — | — | UNIQUE (`uq_items_rental_unit` on `rental_id, inventory_id`) | The same physical unit cannot appear twice on one rental |

---

## 7. Deposits
Security deposit, 1:1 with a rental — and the rental's **settlement record**: what the
shop gives back (`status` / `refund_amount` / `refund_method` / `refund_reference_no`) and,
when the charges outrun the deposit, what the customer still owes (`uncovered_amount` /
`uncovered_status`). Those are two sides of one settlement event, written together in the
same resolution.

`collection_method`/`reference_no` (money IN, at checkout) and `refund_method`/
`refund_reference_no` (money OUT, at resolution) are deliberately separate column pairs
(ADR-0020, amending the earlier single `method` column from schema delta #5): a deposit
collected via GCash but refunded in Cash is two distinct payment events, and one shared
column either mismatched `reference_no` against the wrong event or was silently
overwritten the moment resolution ran.

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| deposit_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| rental_id | INT | NO | — | FK → Rentals, `ON DELETE RESTRICT`; UNIQUE (`uq_deposit_rental`) | 1:1 with the rental; RESTRICT protects a financial record from disappearing with its parent |
| amount | DECIMAL(10,2) | NO | — | CHECK >= 0 | D7: auto-computed (ADR-0013) as the per-unit-rounded sum of the rented units' derived deposits — `Σ ROUND(replacement_cost x pct/100, 2)`, never `ROUND(Σ)` — staff-overridable at checkout |
| status | ENUM('Held','Full Refund','Partial Refund','Forfeited') | NO | 'Held' | — | Resolves to exactly one state once the rental is closed out (Returned/Cancelled) |
| refund_amount | DECIMAL(10,2) | YES | NULL | CHECK NULL or (0 <= refund_amount <= amount) (`chk_deposit_refund`) | Staff-entered on resolution (A7); server shows a computed suggestion of `amount − penalty − damage charges` alongside it. Floored at 0 — a refund can never go negative, so a shortfall is recorded separately rather than as a negative refund |
| collection_method | ENUM('Cash','GCash') | YES | NULL | — | How the deposit was collected at checkout. Written once by `checkout` and never touched again |
| reference_no | VARCHAR(50) | YES | NULL | — | Payment reference for the checkout deposit (e.g. a GCash transaction number). Pairs with `collection_method`; required server-side when `collection_method = 'GCash'`, optional when `'Cash'` — not a DB constraint (business rule, service layer) |
| refund_method | ENUM('Cash','GCash') | YES | NULL | — | How the deposit was refunded at resolution (ADR-0020). NULL while `Held`, and NULL when `Forfeited` — nothing is paid out, so a refund method would be a stray field |
| refund_reference_no | VARCHAR(50) | YES | NULL | — | Payment reference for that refund. Pairs with `refund_method`; required server-side when `refund_method = 'GCash'`, optional when `'Cash'` — not a DB constraint (business rule, service layer, `shared/validate.js`'s `referenceNo()`) |
| resolved_at | DATETIME | YES | NULL | — | Timestamp of resolution |
| uncovered_amount | DECIMAL(10,2) | YES | NULL | CHECK NULL or > 0 (`chk_deposit_uncovered`); paired with `uncovered_status` (`chk_deposit_uncovered_pair`) | The balance the customer still owes when penalty + damage charges exceed the deposit: `charges − (amount − refund_amount)`, floored at 0. Snapshotted at resolution and never recomputed (ADR-0007) — it records what was owed at settlement, keyed off the refund staff actually chose rather than the suggestion. NULL is the only representation of "nothing owed"; `> 0` exists so a meaningless 0.00 balance cannot be stored |
| uncovered_status | ENUM('Outstanding','Paid','Written Off') | YES | NULL | Paired with `uncovered_amount` (`chk_deposit_uncovered_pair`) | Where that balance stands. Set to 'Outstanding' at resolution, then moved once via `POST /api/deposits/:id/settle-balance`. NULL if and only if `uncovered_amount` is NULL — the paired CHECK refuses a half-populated row in either direction, including half-*clearing* one |
| balance_method | ENUM('Cash','GCash') | YES | NULL | — | How the uncovered balance was paid; set only when `uncovered_status` moves to `'Paid'` via settle-balance (business rule, service layer — not a DB constraint) |
| balance_reference_no | VARCHAR(50) | YES | NULL | — | Payment reference for that balance settlement. Required server-side when `balance_method = 'GCash'`, optional when `'Cash'` |
| notes | VARCHAR(255) | YES | NULL | — | Resolution notes, e.g. override rationale |
| created_at | DATETIME | NO | CURRENT_TIMESTAMP | — | Row creation timestamp |

---

## 8. Damage_Assessments
Attaches to a returned rental line; may spawn a maintenance log.

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| assessment_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| rental_item_id | INT | NO | — | FK → Rental_Items, `ON DELETE RESTRICT` | Protects the financial record (`repair_cost`/`charge_to_customer`) from disappearing if the parent rental is removed |
| assessed_by | INT | NO | — | FK → Staff_Users, `ON DELETE RESTRICT` | Staff member who performed the assessment |
| severity | ENUM('Minor','Moderate','Severe','Total Loss') | NO | — | — | Damage severity |
| description | VARCHAR(500) | NO | — | — | What was found |
| repair_cost | DECIMAL(10,2) | NO | 0.00 | CHECK >= 0 | Estimated/actual repair cost |
| charge_to_customer | DECIMAL(10,2) | NO | 0.00 | CHECK >= 0 | Amount charged to the customer (deducted from deposit). **Server-computed** (ADR-0019) from the locked unit's `replacement_cost` × the severity tier percentage; rejected if a caller supplies it for a priced unit. An Administrator may substitute a figure via `charge_override`. Units with `replacement_cost = 0` are unpriced — nothing to compute from, so a manual charge is required instead |
| assessed_at | DATETIME | NO | CURRENT_TIMESTAMP | — | When the assessment was filed (there is no `created_at`; this and `voided_at` are the only timestamps) |
| status | ENUM('Active','Voided') | NO | 'Active' | — | `Voided` supersedes a mis-filed assessment without deleting it (ADR-0031). **Terminal — there is no un-void.** A voided row's charge leaves the deposit arithmetic, and its line counts as unassessed again |
| void_reason | VARCHAR(500) | YES | NULL | — | Why the assessment was withdrawn. Required when `status = 'Voided'`, forbidden otherwise |
| voided_by | INT | YES | NULL | FK → Staff_Users, **no referential action** | Administrator who withdrew it, from the session. The FK omits `ON UPDATE CASCADE` for the same MySQL reason as `Late_Penalties.resolved_by` (errno 3823) |
| voided_at | DATETIME | YES | NULL | — | Stamped by `NOW()` in the guarded UPDATE |
| — | — | — | — | CHECK (`chk_damage_void_fields`) | A voided row always carries a non-blank reason, a voider and a time; an active row carries none of them |

**Voiding is Administrator-only and bounded** (ADR-0031): permitted only while
the rental's deposit is still `Held`, and refused for a `Total Loss`
assessment (it retired the unit) or while a spawned maintenance log is still
open. There is deliberately **no UNIQUE on `rental_item_id`** — the "one
*active* assessment per line" rule must admit many voided rows, and MySQL has
no partial indexes, so the rule is enforced under the line's `FOR UPDATE` lock
in `damage.service.js`.

---

## 9. Maintenance_Logs
Maintenance events on an inventory unit; may be spawned by a damage assessment.

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| maintenance_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| inventory_id | INT | NO | — | FK → Inventory, `ON DELETE RESTRICT` | Unit under maintenance |
| assessment_id | INT | YES | NULL | FK → Damage_Assessments, `ON DELETE SET NULL` | Optional link — not all maintenance is damage-driven; if the assessment is ever removed the log survives with the link cleared |
| maintenance_type | ENUM('Preventive','Corrective','Cleaning','Calibration') | NO | — | — | Type of work |
| status | ENUM('Scheduled','Diagnosing','Awaiting Parts','In Progress','Testing','Completed','Cancelled') | NO | 'Scheduled' | — | Creating a log flips the unit to *Under Maintenance*; completing it reverts to *Available*. **Declaration order is load-bearing**: MySQL sorts an ENUM by declared position, not alphabetically, and the five open stages (`Scheduled`→`Diagnosing`→`Awaiting Parts`→`In Progress`→`Testing`) are declared in running order with the two terminal stages (`Completed`, `Cancelled`) last, so a plain `ORDER BY status` (no enum literals, `db/maintenance.js` `listLogs`) floats open work above finished work and sorts open rows by how far along they are. `Cancelled` is off-pipeline, not a sixth step |
| description | VARCHAR(500) | YES | NULL | — | Work description |
| estimated_cost | DECIMAL(10,2) | YES | NULL | CHECK NULL or >= 0 (`chk_maint_estimated`) | Quote entered once the unit has been looked at. NULL means "not yet quoted" — a real state, deliberately distinct from a genuine 0.00 no-charge job |
| actual_cost | DECIMAL(10,2) | YES | NULL | CHECK NULL or >= 0 (`chk_maint_actual`); `chk_maint_actual_on_complete` requires it NOT NULL when `status = 'Completed'` | The bill, set once the work finishes. NULL until then. Replaces a single `cost` column (schema delta) — one column forced staff to guess a price at scheduling time and then silently overwrote the guess on completion, losing it |
| performed_by | VARCHAR(150) | YES | NULL | — | Free-text technician/vendor name (not an FK — may be an outside shop) |
| expected_ready_date | DATE | YES | NULL | — | Optional forecast of the day the unit is expected back in the rentable pool. NULL means "no estimate given" — never required, since a repair ETA is often a guess (an Awaiting-Parts job waits on a supplier). Revisable on an open log via `PATCH /:id` alongside the estimate; its main payoff is showing roughly when an *Under Maintenance* unit returns. Day granularity, not a timestamp |
| started_at / completed_at | DATETIME | YES | NULL | — | Work timeline |
| created_at | DATETIME | NO | CURRENT_TIMESTAMP | — | Row creation timestamp (used to bucket the Maintenance Cost report by period) |

**Why a finished job must have a bill:** `chk_maint_actual_on_complete` (`CHECK (status <> 'Completed' OR actual_cost IS NOT NULL)`)
makes the rule true of the data itself, regardless of which code path wrote it — the service
also rejects a completion without an `actual_cost` first, so the user gets a clean 422 rather
than a driver error, but the CHECK is what still catches the seed data or any manual SQL.

---

## 10. Maintenance_Events
Append-only stage history for a maintenance log — one row per stage change, plus one row
for the log's creation (`from_stage` NULL). `Maintenance_Logs` only carries where a job is
*now*; without this table, "why has this been Awaiting Parts for a week, and who moved it
there" is unanswerable.

A separate table rather than more columns on `Maintenance_Logs`: an event has its own
identity, actor, and timestamp, so folding the history into the parent as repeating
`stage_1`/`stage_2` columns is exactly the 1NF violation 3NF rules out. It also means
lengthening the pipeline needs no schema change here.

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| event_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| maintenance_id | INT | NO | — | FK → Maintenance_Logs, `ON DELETE CASCADE` (`fk_mevent_log`) | The log this event belongs to |
| from_stage | ENUM('Scheduled','Diagnosing','Awaiting Parts','In Progress','Testing','Completed','Cancelled') | YES | NULL | — | The stage before this event. NULL only on the log's creation event — there was no prior stage |
| to_stage | ENUM('Scheduled','Diagnosing','Awaiting Parts','In Progress','Testing','Completed','Cancelled') | NO | — | — | The stage this event moved the log to |
| note | VARCHAR(500) | YES | NULL | — | Free text; required by the service when `to_stage = 'Cancelled'` (business rule, not a DB constraint) |
| recorded_by | INT | NO | — | FK → Staff_Users, `ON DELETE RESTRICT` (`fk_mevent_staff`) | Staff member who made the change, taken from the session — never the request body |
| recorded_at | DATETIME | NO | CURRENT_TIMESTAMP | — | When the event was recorded |

**`chk_event_stage_change`** — `CHECK (from_stage IS NULL OR from_stage <> to_stage)`: a
no-op move (same stage to itself) is not an event.

**Append-only by construction, not by trigger**: the data layer (`db/maintenanceEvents.js`)
exposes only an insert and a read — no update, no delete — and this schema deliberately
avoids triggers (see the note on `Customers.is_active` below), so append-only-ness is a
property of what code is allowed to call, not of a DB-enforced rule.

**Why `fk_mevent_log` is `ON DELETE CASCADE`**, against this schema's usual RESTRICT-first
policy (ADR-0008, amended by ADR-0025): an event is a child audit row with no meaning apart
from its log, not a financial record worth protecting a parent for — and RESTRICT here would
also make deleting a log impossible, which every maintenance test fixture does in teardown.
The log's *other* FK, `fk_mevent_staff` → `Staff_Users`, stays RESTRICT: who did the work is
the point of an audit row, so a staff member with history cannot be deleted out from under it.

---

## 11. Late_Penalties
Attaches to a rental that was returned late (1:1 with the rental).

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| penalty_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| rental_id | INT | NO | — | FK → Rentals, `ON DELETE RESTRICT`; UNIQUE (`uq_penalty_rental`) | 1:1 with rental, parallels `Deposits`; RESTRICT protects a financial record |
| days_overdue | INT | NO | — | CHECK >= 1 | **Snapshot at assessment time**, frozen from the rental's dates — not recomputed later even if disputed. Minimum 1: a penalty row only exists for a genuinely late return |
| daily_penalty_rate | DECIMAL(10,2) | NO | — | CHECK >= 0 | Rate snapshot copied from `Settings.daily_penalty_rate` at assessment time |
| penalty_amount | DECIMAL(10,2) | — | — | **GENERATED ALWAYS AS (`days_overdue * daily_penalty_rate`) STORED** | Derived column, not redundant data — keeps the dependency declared instead of duplicated. **Never name this column in an INSERT/UPDATE; MySQL computes it.** |
| status | ENUM('Pending','Resolved','Waived') | NO | 'Pending' | — | Penalty lifecycle |
| resolution_method | ENUM('Deposit Deduction','Separate Payment') | YES | NULL | — | Set only when `status = 'Resolved'`; NULL while Pending or Waived |
| payment_method | ENUM('Cash','GCash') | YES | NULL | — | Set only when `resolution_method = 'Separate Payment'` (business rule, service layer — not a DB constraint); NULL for Deposit Deduction, Waived, or Pending |
| reference_no | VARCHAR(50) | YES | NULL | — | Payment reference for that separate payment. Required server-side when `payment_method = 'GCash'`, optional when `'Cash'` |
| assessed_at | DATETIME | NO | CURRENT_TIMESTAMP | — | When the penalty was raised (there is no `created_at`; this and `resolved_at` are the only timestamps) |
| resolved_by | INT | YES | NULL | FK → Staff_Users, **no referential action** | Who decided the penalty, for BOTH outcomes (ADR-0030). Always taken from the session, never the request body. The FK deliberately omits `ON UPDATE CASCADE`, unlike the other staff FKs: MySQL rejects a referential action on a column a CHECK constraint reads (errno 3823), and `chk_penalty_resolution_stamp` reads this column. Harmless — `staff_id` is never updated |
| resolved_at | DATETIME | YES | NULL | — | When it was decided; stamped by `NOW()` in the guarded UPDATE, not by JS |
| waive_reason | VARCHAR(500) | YES | NULL | — | Why the charge was written off. Required when `status = 'Waived'`, forbidden otherwise (ADR-0030) |
| — | — | — | — | CHECK (`chk_penalty_resolution_stamp`) | A decided penalty always names its decider: `status = 'Pending'` ⇔ `resolved_by`/`resolved_at` are both NULL |
| — | — | — | — | CHECK (`chk_penalty_waive_reason`) | `waive_reason IS NOT NULL` ⇔ `status = 'Waived'` |

**Waiving is Administrator-only** (ADR-0030), enforced in
`penalties.service.js` rather than as route middleware — one endpoint serves
both outcomes, and collecting stays Staff-level.

**No penalty row for a currently-out `Overdue` rental** — a penalty is only
assessed once the rental is actually returned late; while still out and overdue
there is nothing to resolve yet.

---

## 12. Settings *(supplemental — not part of the graded 11-table domain set)*
Single-row admin-editable configuration.

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| setting_id | INT | NO | AUTO_INCREMENT | PK | Surrogate key |
| daily_penalty_rate | DECIMAL(10,2) | NO | 0.00 | CHECK >= 0 | Rate used by the late-penalty calculation; admin-editable |
| shop_name | VARCHAR(150) | NO | 'GGF Rentals' | — | Shop name shown on printable receipts; admin-editable |
| shop_address | VARCHAR(255) | NO | '' | — | Shop address shown on printable receipts; admin-editable |
| shop_phone | VARCHAR(50) | NO | '' | — | Shop phone number shown on printable receipts; admin-editable |
| deposit_percentage | DECIMAL(5,2) | NO | 10.00 | CHECK 0-100 | ADR-0013: house-default deposit rate, as a % of `replacement_cost`, used whenever a unit's category has no override (`Equipment_Categories.deposit_percentage IS NULL`) |
| updated_at | DATETIME | NO | CURRENT_TIMESTAMP | auto-updates | Last change timestamp |

**Singleton by convention**: the application always reads/updates the single
row seeded by `db/seed.sql` (no DB-level constraint enforces exactly one row —
this is an app-layer convention, kept deliberately minimal since `Settings`
sits outside the graded 3NF domain set).

---

## 13. sessions *(supplemental — not part of the graded 11-table domain set)*
Storage for `express-session` via `express-mysql-session` (ADR-0003). Defined in
`schema.sql` — the library is configured `createDatabaseTable: false` so that
**all** DDL comes from the committed .sql files, never from application code.
Table/column names deliberately match the library's defaults (hence lowercase),
so no `tableName`/`columnNames` override is needed.

| Column | Type | Null | Default | Constraints / FK | Meaning |
|---|---|---|---|---|---|
| session_id | VARCHAR(128) `utf8mb4_bin` | NO | — | PK | Session ID from the httpOnly cookie |
| expires | INT UNSIGNED | NO | — | — | Unix-epoch expiry (library-managed) |
| data | MEDIUMTEXT `utf8mb4_bin` | YES | NULL | — | Serialized session payload (staff_id, role) |

---

## Cross-cutting notes for graders

- **FK `ON DELETE` policy**, applied consistently:
  - **CASCADE** — two narrow cases, never a financial record:
    - Pure composition: `Rental_Items` → `Rentals` (a line has no meaning
      without its header).
    - A non-financial child audit row whose parent's deletion makes it
      meaningless: `Maintenance_Events` → `Maintenance_Logs` (ADR-0025,
      amending ADR-0008). The event's *other* FK, `recorded_by` →
      `Staff_Users`, stays RESTRICT — who did the work is still an
      accountability record worth protecting.
  - **RESTRICT** — every relationship touching a financial or accountability
    record: `Rentals` → `Customers`/`Staff_Users`; `Rental_Items` →
    `Inventory`; `Deposits`/`Late_Penalties` → `Rentals`;
    `Damage_Assessments` → `Rental_Items`/`Staff_Users`; `Maintenance_Logs` →
    `Inventory`; `Maintenance_Events` → `Staff_Users`; `Inventory` →
    `Equipment_Categories`. Nothing financial or accountability-bearing can
    silently vanish via a parent delete.
  - **SET NULL** — the one genuinely optional link: `Maintenance_Logs.assessment_id`
    → `Damage_Assessments` (most maintenance is not damage-driven).
- **`uq_items_rental_unit`** (`UNIQUE(rental_id, inventory_id)` on
  `Rental_Items`) enforces "one unit per rental" at the DB level, not just in
  application code.
- **`gov_id_last4` masking + `gov_id_hash`** (D1, revised) is a deliberate,
  documented deviation from the original proposal's "store the full number,
  encrypted" — the full ID number is accepted in-flight (request body) only,
  never persisted or logged. Server derives `gov_id_last4` (display) and a
  keyed `gov_id_hash` (HMAC-SHA-256, for duplicate detection + full-number
  search) and discards the raw value. RA 10173 data-minimization intent
  preserved; PCI-DSS last-4-plus-token pattern applied to gov-IDs. Known
  limitation: rotating `GOV_ID_HASH_KEY` invalidates all existing hashes
  (no re-hashing migration path is implemented).
- **`is_active` on `Customers`** (D10) is checked server-side before checkout;
  the DB does not enforce this itself (a business rule, not a constraint),
  since blocking it at the DB layer would require a trigger, which the schema
  deliberately avoids for simplicity.
- **Secondary indexes** (`idx_*` at the end of `schema.sql`) on status, date,
  name, and phone columns are performance aids for the report queries and the
  customer-lookup workflow (PRD §5.1) — they carry no integrity semantics.
  This includes `idx_maint_events_log` (composite, `Maintenance_Events` on
  `(maintenance_id, recorded_at)`): every read of that table is "one log's
  history, oldest first."
