-- =====================================================================
--  Photography Equipment Rental Management System  (IM2 / CIS1204)
--  schema.sql  --  MySQL 8.x  --  InnoDB / utf8mb4
--
--  Idempotent & re-runnable: drops all objects in FK-safe order, then
--  recreates them. 11 domain tables, all in 3NF, every child table carries
--  explicit FK constraints, plus 2 supplemental tables (Settings config,
--  sessions store) that are NOT part of the graded 11. Money =
--  DECIMAL(10,2). Surrogate PKs named <entity>_id. Enumerated states
--  constrained with ENUM.
--
--  Requires MySQL >= 8.0.16 so CHECK constraints are enforced.
--
--  Run:  mysql -u root -p photo_rental < db/schema.sql
-- =====================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS Settings;
DROP TABLE IF EXISTS Late_Penalties;
DROP TABLE IF EXISTS Maintenance_Events;
DROP TABLE IF EXISTS Maintenance_Logs;
DROP TABLE IF EXISTS Damage_Assessments;
DROP TABLE IF EXISTS Deposits;
DROP TABLE IF EXISTS Rental_Items;
DROP TABLE IF EXISTS Rentals;
DROP TABLE IF EXISTS Inventory;
DROP TABLE IF EXISTS Equipment_Categories;
DROP TABLE IF EXISTS Customers;
DROP TABLE IF EXISTS Staff_Users;

SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------
-- 1. Equipment_Categories  --  lookup of equipment types (Camera, Lens…)
-- ---------------------------------------------------------------------
CREATE TABLE Equipment_Categories (
  category_id        INT AUTO_INCREMENT PRIMARY KEY,
  name               VARCHAR(100)  NOT NULL,
  description        VARCHAR(255)  NULL,
  default_daily_rate DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  deposit_percentage DECIMAL(5,2)  NULL,   -- ADR-0013: per-class deposit rate as a
                                           -- % of replacement_cost; NULL inherits the
                                           -- house rate in Settings.deposit_percentage
  created_at         DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_category_name UNIQUE (name),
  CONSTRAINT chk_category_rate CHECK (default_daily_rate >= 0),
  CONSTRAINT chk_category_deposit_pct
      CHECK (deposit_percentage IS NULL OR (deposit_percentage >= 0 AND deposit_percentage <= 100))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 2. Inventory  --  one physical, serialized unit per row
-- ---------------------------------------------------------------------
CREATE TABLE Inventory (
  inventory_id     INT AUTO_INCREMENT PRIMARY KEY,
  category_id      INT           NOT NULL,
  serial_number    VARCHAR(100)  NOT NULL,
  model            VARCHAR(150)  NOT NULL,
  brand            VARCHAR(100)  NULL,
  daily_rate       DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  -- ADR-0013: the deposit is no longer stored per unit. It is derived at
  -- checkout from replacement_cost x the unit's category deposit_percentage
  -- (falling back to Settings.deposit_percentage). Projections still expose
  -- the derived figure under the alias `deposit_amount` for consumers.
  replacement_cost DECIMAL(10,2) NOT NULL DEFAULT 0.00,   -- what the unit costs to replace (D7);
                                                          -- anchors the Lost/Total-Loss charge AND the derived deposit
  availability     ENUM('Available','Rented Out','Under Maintenance','Retired')
                                 NOT NULL DEFAULT 'Available',
  condition_notes  VARCHAR(255)  NULL,
  acquired_date    DATE          NULL,
  created_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
                                 ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT uq_inventory_serial UNIQUE (serial_number),
  CONSTRAINT fk_inventory_category FOREIGN KEY (category_id)
      REFERENCES Equipment_Categories (category_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT chk_inventory_rate        CHECK (daily_rate >= 0),
  CONSTRAINT chk_inventory_replacement CHECK (replacement_cost >= 0),
  -- Deliberately NOT `acquired_date <= CURDATE()`: MySQL 8 rejects any
  -- non-deterministic function (CURDATE(), NOW(), ...) inside a CHECK
  -- expression with errno 3814 ("disallowed function"), verified empirically
  -- against a scratch DB. A future-date rule is inherently time-relative, so
  -- it is enforced in the service layer (inventory.service.js) instead,
  -- where "today" can be read at write time. This CHECK only catches a
  -- fat-fingered 4-digit year ('1025-01-01' for '2025-01-01') — a
  -- deterministic sanity floor, not the real rule.
  CONSTRAINT chk_inventory_acquired    CHECK (acquired_date IS NULL OR acquired_date >= '1900-01-01')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 3. Customers  --  gov-ID stored MASKED (type + last 4) per RA 10173
-- ---------------------------------------------------------------------
CREATE TABLE Customers (
  customer_id    INT AUTO_INCREMENT PRIMARY KEY,
  first_name     VARCHAR(100)  NOT NULL,
  last_name      VARCHAR(100)  NOT NULL,
  phone          VARCHAR(30)   NULL,
  email          VARCHAR(150)  NULL,
  address        VARCHAR(255)  NULL,
  gov_id_type    VARCHAR(40)   NULL,   -- e.g. 'Driver''s License', 'Passport'
  gov_id_last4   CHAR(4)       NULL,   -- masked: only last 4 digits retained
  gov_id_hash    CHAR(64)      NULL,   -- HMAC-SHA256 (hex) of normalized full ID; raw number never stored
  is_active      TINYINT(1)    NOT NULL DEFAULT 1,   -- inactive customers are blocked from checkout
  created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 4. Staff_Users  --  auth + RBAC (bcrypt hash, Staff / Administrator)
-- ---------------------------------------------------------------------
CREATE TABLE Staff_Users (
  staff_id       INT AUTO_INCREMENT PRIMARY KEY,
  username       VARCHAR(50)   NOT NULL,
  password_hash  VARCHAR(255)  NOT NULL,   -- bcrypt, never plaintext
  full_name      VARCHAR(150)  NOT NULL,
  role           ENUM('Staff','Administrator') NOT NULL DEFAULT 'Staff',
  is_active      TINYINT(1)    NOT NULL DEFAULT 1,
  created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_staff_username UNIQUE (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 5. Rentals  --  header; 1 customer, processed by 1 staff member
-- ---------------------------------------------------------------------
CREATE TABLE Rentals (
  rental_id            INT AUTO_INCREMENT PRIMARY KEY,
  customer_id          INT           NOT NULL,
  staff_id             INT           NOT NULL,
  rental_date          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expected_return_date DATE          NOT NULL,
  actual_return_date   DATETIME      NULL,
  status               ENUM('Active','Returned','Overdue')
                                     NOT NULL DEFAULT 'Active',
  total_amount         DECIMAL(10,2) NOT NULL DEFAULT 0.00,   -- frozen bill snapshot: sum of line_subtotals, set at checkout
  notes                VARCHAR(255)  NULL,
  created_at           DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rentals_customer FOREIGN KEY (customer_id)
      REFERENCES Customers (customer_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_rentals_staff FOREIGN KEY (staff_id)
      REFERENCES Staff_Users (staff_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT chk_rentals_total CHECK (total_amount >= 0),
  CONSTRAINT chk_rentals_expected CHECK (expected_return_date >= DATE(rental_date)),
  CONSTRAINT chk_rentals_actual   CHECK (actual_return_date IS NULL OR
                                         actual_return_date >= rental_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 6. Rental_Items  --  lines; one serialized unit per line
--     Deleting a rental header cascades its lines (composition).
-- ---------------------------------------------------------------------
CREATE TABLE Rental_Items (
  rental_item_id     INT AUTO_INCREMENT PRIMARY KEY,
  rental_id          INT           NOT NULL,
  inventory_id       INT           NOT NULL,
  daily_rate         DECIMAL(10,2) NOT NULL,   -- rate snapshot at checkout
  checkout_condition VARCHAR(255)  NULL,       -- condition snapshot at checkout (dispute evidence)
  returned_at        DATETIME      NULL,
  return_condition   ENUM('Good','Damaged','Lost') NULL,
  line_subtotal      DECIMAL(10,2) NOT NULL,   -- expected-duration days * daily_rate, set at CHECKOUT;
                                                -- frozen bill snapshot (deliberately stored, not live-derived)
  CONSTRAINT uq_items_rental_unit UNIQUE (rental_id, inventory_id),   -- a serialized unit appears at most once per rental
  CONSTRAINT fk_items_rental FOREIGN KEY (rental_id)
      REFERENCES Rentals (rental_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_items_inventory FOREIGN KEY (inventory_id)
      REFERENCES Inventory (inventory_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT chk_items_rate     CHECK (daily_rate >= 0),
  CONSTRAINT chk_items_subtotal CHECK (line_subtotal >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 7. Deposits  --  1:1 with a rental (UNIQUE rental_id)
--     Also the rental's SETTLEMENT record: the refund side (status /
--     refund_amount / refund_method / refund_reference_no) and, when charges
--     exceed the deposit, the balance the customer still owes
--     (uncovered_amount / uncovered_status). The refund can never go
--     negative (chk_deposit_refund) -- a shortfall is a separate fact, not a
--     negative refund.
--
--     collection_method/reference_no (money IN, at checkout) and
--     refund_method/refund_reference_no (money OUT, at resolution) are
--     deliberately separate column pairs (ADR-0020, amending schema delta #5's
--     original single `method` column): a GCash collection resolved with a
--     Cash refund is two distinct payment events, and collapsing them into
--     one column either mismatched `reference_no` against the wrong event or
--     silently overwrote the collection method the moment resolve() ran.
-- ---------------------------------------------------------------------
CREATE TABLE Deposits (
  deposit_id            INT AUTO_INCREMENT PRIMARY KEY,
  rental_id             INT           NOT NULL,
  amount                DECIMAL(10,2) NOT NULL,
  status                ENUM('Held','Full Refund','Partial Refund','Forfeited')
                                      NOT NULL DEFAULT 'Held',
  refund_amount         DECIMAL(10,2) NULL,
  collection_method     ENUM('Cash','GCash') NULL,   -- how the deposit was collected at checkout
  reference_no          VARCHAR(50)   NULL,   -- payment reference for the checkout deposit; pairs with collection_method, required server-side when collection_method = 'GCash'
  refund_method         ENUM('Cash','GCash') NULL,   -- how the deposit was refunded at resolution; NULL while Held or when Forfeited (nothing paid out)
  refund_reference_no   VARCHAR(50)   NULL,   -- payment reference for that refund; pairs with refund_method, required server-side when refund_method = 'GCash'
  resolved_at           DATETIME      NULL,
  uncovered_amount      DECIMAL(10,2) NULL,   -- penalty + damage charges - deposit, when positive;
                                      -- snapshotted at resolution, never recomputed (ADR-0007)
  uncovered_status      ENUM('Outstanding','Paid','Written Off') NULL,
  balance_method        ENUM('Cash','GCash') NULL,   -- how the uncovered balance was paid; set only when uncovered_status moves to 'Paid'
  balance_reference_no  VARCHAR(50)   NULL,   -- payment reference for that balance settlement; required server-side when balance_method = 'GCash'
  notes                 VARCHAR(255)  NULL,
  created_at            DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_deposit_rental UNIQUE (rental_id),
  CONSTRAINT fk_deposit_rental FOREIGN KEY (rental_id)
      REFERENCES Rentals (rental_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,   -- protect financial record
  CONSTRAINT chk_deposit_amount CHECK (amount >= 0),
  CONSTRAINT chk_deposit_refund CHECK (refund_amount IS NULL OR
                                       (refund_amount >= 0 AND refund_amount <= amount)),
  CONSTRAINT chk_deposit_uncovered CHECK (uncovered_amount IS NULL OR uncovered_amount > 0),
  -- Both NULL (no shortfall) or both set (a shortfall, and where it stands).
  -- A half-populated pair -- an amount nobody is tracking, or a status for no
  -- amount -- is meaningless, so the DB refuses it.
  CONSTRAINT chk_deposit_uncovered_pair CHECK ((uncovered_amount IS NULL) = (uncovered_status IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 8. Damage_Assessments  --  attaches to a returned rental_item
-- ---------------------------------------------------------------------
CREATE TABLE Damage_Assessments (
  assessment_id      INT AUTO_INCREMENT PRIMARY KEY,
  rental_item_id     INT           NOT NULL,
  assessed_by        INT           NOT NULL,   -- Staff_Users.staff_id
  severity           ENUM('Minor','Moderate','Severe','Total Loss') NOT NULL,
  description        VARCHAR(500)  NOT NULL,
  repair_cost        DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  charge_to_customer DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  assessed_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- A mis-filed assessment used to be permanent: the row could not be deleted
  -- (the FK below is RESTRICT, on purpose) and there was no lifecycle column,
  -- so a wrong severity or a wrong cost stood forever. 'Voided' supersedes a
  -- row without erasing it. Terminal — there is no un-void (ADR-0031).
  status             ENUM('Active','Voided') NOT NULL DEFAULT 'Active',
  void_reason        VARCHAR(500)  NULL,
  voided_by          INT           NULL,   -- Staff_Users.staff_id, from the session
  voided_at          DATETIME      NULL,
  CONSTRAINT fk_damage_item FOREIGN KEY (rental_item_id)
      REFERENCES Rental_Items (rental_item_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,   -- protect financial record (repair_cost / charge_to_customer)
  CONSTRAINT fk_damage_staff FOREIGN KEY (assessed_by)
      REFERENCES Staff_Users (staff_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
  -- No referential action on voided_by, same MySQL restriction as
  -- Late_Penalties.resolved_by: a column read by a CHECK cannot carry one
  -- (errno 3823). The default still refuses to delete a staff account that
  -- voided something.
  CONSTRAINT fk_damage_voider FOREIGN KEY (voided_by)
      REFERENCES Staff_Users (staff_id),
  CONSTRAINT chk_damage_repair CHECK (repair_cost >= 0),
  CONSTRAINT chk_damage_charge CHECK (charge_to_customer >= 0),
  -- A void always says who and why; an active row carries none of it.
  -- CHAR_LENGTH(TRIM(...)) for the same reason as Late_Penalties' waiver
  -- reason: '' satisfies IS NOT NULL and would leave a blank justification.
  CONSTRAINT chk_damage_void_fields CHECK (
    (status = 'Active' AND void_reason IS NULL AND voided_by IS NULL AND voided_at IS NULL) OR
    (status = 'Voided' AND void_reason IS NOT NULL AND CHAR_LENGTH(TRIM(void_reason)) > 0
                       AND voided_by IS NOT NULL AND voided_at IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 9. Maintenance_Logs  --  on an Inventory unit; may be spawned by a
--     Damage_Assessment. Completing a log reverts availability.
-- ---------------------------------------------------------------------
CREATE TABLE Maintenance_Logs (
  maintenance_id   INT AUTO_INCREMENT PRIMARY KEY,
  inventory_id     INT           NOT NULL,
  assessment_id    INT           NULL,   -- nullable: not all maintenance is damage-driven
  maintenance_type ENUM('Preventive','Corrective','Cleaning','Calibration') NOT NULL,
  -- DECLARATION ORDER IS LOAD-BEARING -- do not alphabetise. MySQL sorts an
  -- ENUM by declared position, and the two terminal stages sit last on
  -- purpose, so `ORDER BY status` floats open work above finished work with
  -- no enum literals in the query at all (db/maintenance.js listLogs). The
  -- five open stages are in running order, so open rows also sort by how far
  -- along they are. 'Cancelled' is off-pipeline, not a sixth step.
  status           ENUM('Scheduled','Diagnosing','Awaiting Parts','In Progress','Testing','Completed','Cancelled')
                                 NOT NULL DEFAULT 'Scheduled',
  description      VARCHAR(500)  NULL,
  -- Two costs, not one. Nobody can price a repair at scheduling time -- the
  -- quote arrives after a look at the unit, and the bill after the work --
  -- so a single column forced staff to guess and then silently overwrote the
  -- guess on completion, losing it. NULL estimated_cost means "not yet
  -- quoted" (a real state, distinct from a genuine 0.00 no-charge job).
  estimated_cost   DECIMAL(10,2) NULL,
  actual_cost      DECIMAL(10,2) NULL,   -- NULL until the job completes
  performed_by     VARCHAR(150)  NULL,
  started_at       DATETIME      NULL,
  completed_at     DATETIME      NULL,
  created_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_maint_inventory FOREIGN KEY (inventory_id)
      REFERENCES Inventory (inventory_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_maint_assessment FOREIGN KEY (assessment_id)
      REFERENCES Damage_Assessments (assessment_id)
      ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT chk_maint_estimated CHECK (estimated_cost IS NULL OR estimated_cost >= 0),
  CONSTRAINT chk_maint_actual    CHECK (actual_cost    IS NULL OR actual_cost    >= 0),
  -- A finished job has a bill. The service rejects a completion without one
  -- first (so the user gets a clean 422 rather than a driver error); this
  -- makes the rule true of the DATA regardless of which code path wrote it,
  -- including the seed and any manual SQL. Deterministic -- no NOW()/CURDATE()
  -- -- so it is a legal CHECK expression (cf. chk_inventory_acquired above).
  CONSTRAINT chk_maint_actual_on_complete
      CHECK (status <> 'Completed' OR actual_cost IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 10. Maintenance_Events  --  append-only stage history for one log.
--     One row per stage change, plus one for the log's creation
--     (from_stage NULL). This is what makes a log's progress legible:
--     Maintenance_Logs carries only where a job is NOW, so without this
--     table "why has this been Awaiting Parts for a week, and who moved
--     it there" is unanswerable.
--
--     A separate table rather than more columns on Maintenance_Logs: an
--     event has its own identity, actor and timestamp, so folding the
--     history into the parent as repeating stage_1/stage_2 columns is
--     precisely the 1NF violation 3NF is meant to rule out. It also means
--     lengthening the pipeline needs no schema change here.
--
--     Append-only by construction, not by trigger: db/maintenanceEvents.js
--     exposes only an insert and a read, and this schema deliberately
--     avoids triggers (see the data dictionary's design notes).
-- ---------------------------------------------------------------------
CREATE TABLE Maintenance_Events (
  event_id       INT AUTO_INCREMENT PRIMARY KEY,
  maintenance_id INT           NOT NULL,
  -- NULL only on the log's creation event -- there was no prior stage.
  from_stage     ENUM('Scheduled','Diagnosing','Awaiting Parts','In Progress','Testing','Completed','Cancelled') NULL,
  to_stage       ENUM('Scheduled','Diagnosing','Awaiting Parts','In Progress','Testing','Completed','Cancelled') NOT NULL,
  note           VARCHAR(500)  NULL,      -- required by the service when to_stage = 'Cancelled'
  recorded_by    INT           NOT NULL,  -- Staff_Users.staff_id, from the session (never the request body)
  recorded_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- CASCADE, against this schema's usual RESTRICT/SET NULL policy (ADR-0008):
  -- an event is a child audit row with no meaning apart from its log, not a
  -- financial record worth protecting a parent for. RESTRICT here would also
  -- make deleting a log impossible, which every maintenance test fixture does
  -- in teardown.
  CONSTRAINT fk_mevent_log FOREIGN KEY (maintenance_id)
      REFERENCES Maintenance_Logs (maintenance_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
  -- RESTRICT: who did the work is the point of an audit row, so a staff
  -- member with history cannot be deleted out from under it.
  CONSTRAINT fk_mevent_staff FOREIGN KEY (recorded_by)
      REFERENCES Staff_Users (staff_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
  -- A no-op move is not an event.
  CONSTRAINT chk_event_stage_change CHECK (from_stage IS NULL OR from_stage <> to_stage)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 11. Late_Penalties  --  attaches to an overdue rental
--      penalty_amount = days_overdue * daily_penalty_rate
-- ---------------------------------------------------------------------
CREATE TABLE Late_Penalties (
  penalty_id         INT AUTO_INCREMENT PRIMARY KEY,
  rental_id          INT           NOT NULL,
  days_overdue       INT           NOT NULL,   -- snapshot at assessment time (frozen from the rental's dates)
  daily_penalty_rate DECIMAL(10,2) NOT NULL,
  -- Derived via a declared STORED generated column (never written by app code);
  -- the declared dependency keeps 3NF intact.
  penalty_amount     DECIMAL(10,2) AS (days_overdue * daily_penalty_rate) STORED,
  status             ENUM('Pending','Resolved','Waived') NOT NULL DEFAULT 'Pending',
  -- How a Resolved penalty was settled; NULL while Pending/Waived.
  resolution_method  ENUM('Deposit Deduction','Separate Payment') NULL,
  payment_method     ENUM('Cash','GCash') NULL,   -- set only when resolution_method = 'Separate Payment'
  reference_no       VARCHAR(50)   NULL,          -- payment reference for that payment; required server-side when payment_method = 'GCash'
  assessed_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Who decided this penalty, and when. Set for BOTH outcomes, NULL while
  -- Pending. Parallels Damage_Assessments.assessed_by: deciding a penalty
  -- moves real money, so it should not be anonymous. Always taken from the
  -- session, never from the request body.
  resolved_by        INT           NULL,   -- Staff_Users.staff_id
  resolved_at        DATETIME      NULL,
  -- Why the penalty was written off. Required on 'Waived' and forbidden
  -- otherwise, the same conditional shape resolution_method has for 'Resolved'.
  -- A waiver is the one outcome that collects nothing, so it carries a reason.
  waive_reason       VARCHAR(500)  NULL,
  CONSTRAINT fk_penalty_rental FOREIGN KEY (rental_id)
      REFERENCES Rentals (rental_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,   -- protect financial record
  -- No ON DELETE/ON UPDATE clause here, unlike the other staff FKs: MySQL
  -- rejects a referential action on any column a CHECK constraint reads
  -- (errno 3823), and chk_penalty_resolution_stamp reads resolved_by. The
  -- omitted actions cost nothing — the default still refuses to delete a staff
  -- account that has decided a penalty, and staff_id is an AUTO_INCREMENT key
  -- that is never updated, so the CASCADE had nothing to cascade.
  CONSTRAINT fk_penalty_resolver FOREIGN KEY (resolved_by)
      REFERENCES Staff_Users (staff_id),
  CONSTRAINT uq_penalty_rental  UNIQUE (rental_id),  -- 1:1 with rental (parallels Deposits)
  -- >= 1: a penalty row only exists for a genuinely late return, so
  -- penalty_amount is guaranteed > 0 whenever the rate is > 0.
  CONSTRAINT chk_penalty_days   CHECK (days_overdue >= 1),
  CONSTRAINT chk_penalty_rate   CHECK (daily_penalty_rate >= 0),
  -- Attribution is not optional: a decided penalty always names its decider,
  -- an undecided one never does. Makes "who waived this?" unanswerable-by-NULL
  -- impossible rather than merely discouraged.
  CONSTRAINT chk_penalty_resolution_stamp CHECK (
    (status =  'Pending' AND resolved_by IS NULL     AND resolved_at IS NULL) OR
    (status <> 'Pending' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL)
  ),
  -- TRIM/CHAR_LENGTH, not just IS NOT NULL: '' is NOT NULL, so a
  -- presence-only check would accept an attributed but unexplained waiver —
  -- exactly the gap this constraint exists to close. Both functions are
  -- deterministic, so this stays a legal CHECK (no errno 3814 risk).
  CONSTRAINT chk_penalty_waive_reason CHECK (
    (status =  'Waived' AND waive_reason IS NOT NULL AND CHAR_LENGTH(TRIM(waive_reason)) > 0) OR
    (status <> 'Waived' AND waive_reason IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 12. Settings  --  supplemental single-row config (admin-editable).
--     NOT part of the graded 11-table 3NF domain set. Holds the
--     configurable daily penalty rate plus shop identity (name/address/
--     phone) shown on printable receipts. Seed exactly one row via
--     seed.sql; the app reads/updates that single row (singleton by
--     convention).
-- ---------------------------------------------------------------------
CREATE TABLE Settings (
  setting_id         INT AUTO_INCREMENT PRIMARY KEY,
  daily_penalty_rate DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  deposit_percentage DECIMAL(5,2)  NOT NULL DEFAULT 10.00,   -- ADR-0013: house-default
                                                             -- deposit rate (% of replacement_cost)
  shop_name          VARCHAR(150)  NOT NULL DEFAULT 'GGF Rentals',
  shop_address       VARCHAR(255)  NOT NULL DEFAULT '',
  shop_phone         VARCHAR(50)   NOT NULL DEFAULT '',
  updated_at         DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
                                   ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_settings_penalty CHECK (daily_penalty_rate >= 0),
  CONSTRAINT chk_settings_deposit_pct CHECK (deposit_percentage >= 0 AND deposit_percentage <= 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- 13. sessions  --  supplemental express-session store (ADR-0003).
--     NOT part of the graded 11-table 3NF domain set. Owned here (not
--     auto-created by the app) so ALL schema comes from committed .sql
--     files; express-mysql-session is configured createDatabaseTable:false.
--     Name/columns match that library's defaults exactly, so no
--     tableName/columnNames override is needed in code.
-- ---------------------------------------------------------------------
CREATE TABLE sessions (
  session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  expires    INT UNSIGNED NOT NULL,
  data       MEDIUMTEXT   COLLATE utf8mb4_bin
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- Secondary indexes on frequently-filtered FK / status columns
-- (FK columns are auto-indexed by InnoDB; these aid report queries)
-- ---------------------------------------------------------------------
CREATE INDEX idx_inventory_availability ON Inventory (availability);
CREATE INDEX idx_rentals_status         ON Rentals (status);
CREATE INDEX idx_rentals_dates          ON Rentals (rental_date, expected_return_date);
CREATE INDEX idx_maint_status           ON Maintenance_Logs (status);
-- Composite: every read of this table is "one log's history, oldest first".
CREATE INDEX idx_maint_events_log       ON Maintenance_Events (maintenance_id, recorded_at);
CREATE INDEX idx_customers_name         ON Customers (last_name, first_name);
CREATE INDEX idx_customers_phone        ON Customers (phone);

-- Unique index on the keyed HMAC hash of the full gov-ID number. Nullable
-- + unique: MySQL permits many NULLs in a unique index, so ID-less customers
-- are unaffected. Backs both duplicate detection at registration and
-- full-number search lookup.
CREATE UNIQUE INDEX uq_customers_gov_hash ON Customers (gov_id_hash);
