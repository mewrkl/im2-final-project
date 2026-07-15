-- =====================================================================
--  Photography Equipment Rental Management System  (IM2 / CIS1204)
--  seed.sql  --  demo data for MySQL 8.x
--
--  Idempotency approach: DELETE FROM every table in FK-safe CHILD-FIRST
--  order, reset AUTO_INCREMENT counters, then INSERT fixed-id rows.
--  Safe to re-run any number of times against a schema already created
--  by db/schema.sql. Does NOT drop/recreate tables (schema.sql owns that).
--
--  Run from cmd.exe or Git Bash (NOT a PowerShell pipe -- it re-encodes the
--  file and corrupts non-ASCII data even with --default-character-set set):
--    mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u root -p photo_rental < db/seed.sql
--
--  Dev login passwords (plaintext, for local testing only -- see README):
--    admin   / admin123   (Administrator)
--    jcruz   / staff123   (Staff, active)
--    rdela   / staff123   (Staff, INACTIVE -- login should be blocked)
-- =====================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

DELETE FROM Late_Penalties;
DELETE FROM Maintenance_Logs;
DELETE FROM Damage_Assessments;
DELETE FROM Deposits;
DELETE FROM Rental_Items;
DELETE FROM Rentals;
DELETE FROM Inventory;
DELETE FROM Customers;
DELETE FROM Staff_Users;
DELETE FROM Equipment_Categories;
DELETE FROM Settings;

ALTER TABLE Late_Penalties     AUTO_INCREMENT = 1;
ALTER TABLE Maintenance_Logs   AUTO_INCREMENT = 1;
ALTER TABLE Damage_Assessments AUTO_INCREMENT = 1;
ALTER TABLE Deposits           AUTO_INCREMENT = 1;
ALTER TABLE Rental_Items       AUTO_INCREMENT = 1;
ALTER TABLE Rentals            AUTO_INCREMENT = 1;
ALTER TABLE Inventory          AUTO_INCREMENT = 1;
ALTER TABLE Customers          AUTO_INCREMENT = 1;
ALTER TABLE Staff_Users        AUTO_INCREMENT = 1;
ALTER TABLE Equipment_Categories AUTO_INCREMENT = 1;
ALTER TABLE Settings           AUTO_INCREMENT = 1;

SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------
-- Settings -- exactly one row (admin-editable daily penalty rate +
-- shop identity shown on printable receipts)
-- ---------------------------------------------------------------------
INSERT INTO Settings (setting_id, daily_penalty_rate, shop_name, shop_address, shop_phone) VALUES
  (1, 150.00, 'GGF Rentals', '210 Aguirre Ave, BF Homes, Parañaque City', '(02) 8234-5678');

-- ---------------------------------------------------------------------
-- Equipment_Categories -- the 5 categories from the PRD
-- ---------------------------------------------------------------------
INSERT INTO Equipment_Categories (category_id, name, description, default_daily_rate) VALUES
  (1, 'Camera Bodies',      'Mirrorless and DSLR camera bodies',            800.00),
  (2, 'Lenses',             'Prime and zoom lenses, various mounts',        500.00),
  (3, 'Lighting Equipment', 'Strobes, speedlights, continuous LED panels',  400.00),
  (4, 'Tripods',            'Tripods, monopods, and stabilizing rigs',      200.00),
  (5, 'Accessories',        'Memory cards, straps, and small accessories',  100.00);

-- ---------------------------------------------------------------------
-- Staff_Users -- 1 Administrator + 2 Staff (one inactive)
-- bcrypt cost-10 hashes generated with bcryptjs (see README for plaintext)
-- ---------------------------------------------------------------------
INSERT INTO Staff_Users (staff_id, username, password_hash, full_name, role, is_active) VALUES
  (1, 'admin', '$2b$10$QxYZSchXgjTOaKNRwbHsa.KnqkN7jWiTBT/Scaatx1uYB/tmYZFa.', 'Maria Santos',      'Administrator', 1),
  (2, 'jcruz', '$2b$10$yUiWPSMy9b.3WuX4zqK/a.ERklHQSYGysgvVj3todwbfqp4mBtXBq', 'Juan Cruz',          'Staff',          1),
  (3, 'rdela', '$2b$10$yUiWPSMy9b.3WuX4zqK/a.ERklHQSYGysgvVj3todwbfqp4mBtXBq', 'Rosa Dela Cruz',     'Staff',          0);

-- ---------------------------------------------------------------------
-- Customers -- ~6 PH-context profiles, gov-ID masked, one inactive
-- gov_id_hash intentionally omitted (stays NULL): seed rows never had a real
-- full gov-ID number captured, and the hash is env-key-dependent (HMAC keyed
-- with GOV_ID_HASH_KEY) so a portable seed script cannot precompute one.
-- ---------------------------------------------------------------------
INSERT INTO Customers (customer_id, first_name, last_name, phone, email, address, gov_id_type, gov_id_last4, is_active) VALUES
  (1, 'Ana',     'Reyes',      '09171234501', 'ana.reyes@gmail.com',      'Blk 5 Lot 12, Better Living Subdivision, Parañaque City', 'Driver''s License', '4821', 1),
  (2, 'Mark',    'Villanueva', '09182345602', 'mark.villanueva@yahoo.com','88 Katipunan Ave, Quezon City',                            'UMID',               '5573', 1),
  (3, 'Liza',    'Fernandez',  '09193456703', 'liza.fernandez@gmail.com', '120 Osmeña Blvd, Cebu City',                               'Passport',           '2298', 1),
  (4, 'Paolo',   'Garcia',     '09204567804', 'paolo.garcia@outlook.com', '45 Rizal St, Davao City',                                  'Postal ID',          '7734', 1),
  (5, 'Carmela', 'Torres',     '09215678905', 'carmela.torres@gmail.com', '77 Session Rd, Baguio City',                               'PhilHealth ID',      '3341', 1),
  (6, 'Ramon',   'Aquino',     '09226789006', 'ramon.aquino@gmail.com',   '15 Magsaysay Ave, Iloilo City',                            'SSS ID',             '9910', 0);

-- ---------------------------------------------------------------------
-- Inventory -- 14 serialized units across all 5 categories
--  Availability plan: 9 Available, 3 Rented Out (match active rentals),
--  1 Under Maintenance (matches open log), 1 Retired (lost unit, rental f)
-- ---------------------------------------------------------------------
--  replacement_cost is what the shop pays to put the unit back on the shelf --
--  the anchor for a Lost/Total-Loss charge. It is deliberately far above
--  deposit_amount on the high-value bodies and glass: a deposit is what a
--  customer will plausibly hand over, not what the gear is worth, which is
--  exactly why a loss can outrun the deposit held against it.
INSERT INTO Inventory (inventory_id, category_id, serial_number, model, brand, daily_rate, deposit_amount, replacement_cost, availability, condition_notes, acquired_date) VALUES
  (1,  1, 'CN-R6M2-001', 'EOS R6 Mark II',              'Canon',    1200.00, 15000.00, 145000.00, 'Rented Out',        'Excellent condition',            '2024-11-05'),
  (2,  1, 'SY-A7M4-002', 'Alpha A7 IV',                 'Sony',     1100.00, 14000.00, 135000.00, 'Rented Out',        'Good condition, light use',      '2024-09-12'),
  (3,  1, 'NK-Z6M3-003', 'Z6 III',                      'Nikon',    1000.00, 13000.00, 125000.00, 'Available',         'Good condition',                 '2025-01-20'),
  (4,  2, 'RF2470-004',  'RF 24-70mm f/2.8L IS USM',    'Canon',     700.00,  8000.00, 130000.00, 'Available',         'Good condition',                 '2024-11-05'),
  (5,  2, 'FE70200-005', 'FE 70-200mm f/2.8 GM II',     'Sony',      750.00,  9000.00, 145000.00, 'Rented Out',        'Good condition, minor hood scuff','2024-09-12'),
  (6,  2, 'SG35-006',    '35mm f/1.4 DG HSM Art',       'Sigma',     450.00,  5000.00,  45000.00, 'Available',         'Good condition',                 '2024-06-15'),
  (7,  2, 'NKZ50-007',   'Nikkor Z 50mm f/1.8 S',       'Nikon',     300.00,  3000.00,  32000.00, 'Available',         'Like new',                        '2025-01-20'),
  (8,  3, 'GDAD200-008', 'AD200 Pro',                   'Godox',     500.00,  4000.00,  22000.00, 'Available',         'Good condition',                 '2024-08-01'),
  (9,  3, 'GDSL60-009',  'SL60W LED',                   'Godox',     350.00,  3000.00,  12000.00, 'Under Maintenance', 'Undergoing routine cleaning',    '2024-08-01'),
  (10, 3, 'NW660-010',   '660 LED Panel',               'Neewer',    300.00,  2500.00,   6000.00, 'Available',         'Good condition',                 '2024-08-01'),
  (11, 4, 'MF055-011',   'MT055 Aluminum Tripod',       'Manfrotto', 250.00,  2000.00,  15000.00, 'Available',         'Repaired leg lock, good',        '2024-05-10'),
  (12, 4, 'BNTORT-012',  'Tortoise Tabletop Tripod',    'Benro',     200.00,  1500.00,   9000.00, 'Available',         'Good condition',                 '2024-05-10'),
  (13, 5, 'SDCF128-013', 'Extreme Pro 128GB CFexpress', 'SanDisk',   150.00,  5000.00,   6500.00, 'Retired',           'Reported lost by customer',      '2025-02-01'),
  (14, 5, 'PDSTRAP-014', 'Slide Lite Camera Strap',     'Peak Design',100.00, 1000.00,   4000.00, 'Available',         'Good condition',                 '2025-02-01');

-- ---------------------------------------------------------------------
-- Rentals -- 8 headers covering every required lifecycle case
--  (a) rental 1: active, on time
--  (b) rental 2: active, past expected return -> Overdue (2 items)
--  (c) rental 3: returned on time -> Full Refund
--  (d) rental 4: returned late -> penalty Resolved/Deposit Deduction, Partial Refund
--  (e) rental 5: returned damaged -> Damage_Assessment + Maintenance_Log, Partial Refund
--  (f) rental 6: returned Lost line -> Total Loss charge > deposit -> Forfeited + shortfall
--  (g) rental 7: returned late, penalty Waived -> Full Refund
--  (h) rental 8: returned on time, deposit still Held -> the settlement queue's
--      starting state (the one case staff actually act on)
--
--  Rental 1's dates are relative to CURDATE() on purpose. Every other row is a
--  fixed historical fact, but "active, on time" is the one story a hardcoded
--  date cannot keep telling -- pinned to 2026-07-10 it silently became Overdue
--  once that day passed, contradicting this very comment. Day math in SQL per
--  ADR-0006. The 5-day span is preserved so the frozen line_subtotal below
--  (5 days x 1,200.00 = 6,000.00) stays true to D8.
-- ---------------------------------------------------------------------
INSERT INTO Rentals (rental_id, customer_id, staff_id, rental_date, expected_return_date, actual_return_date, status, total_amount, notes) VALUES
  (1, 1, 2, TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 2 DAY), '09:00:00'), DATE_ADD(CURDATE(), INTERVAL 3 DAY), NULL, 'Active',   6000.00,  NULL),
  (2, 2, 1, '2026-06-20 10:00:00', '2026-06-27', NULL,                   'Overdue', 12950.00,  NULL),
  (3, 3, 2, '2026-06-01 09:00:00', '2026-06-05', '2026-06-05 17:00:00',  'Returned', 1200.00,  NULL),
  (4, 4, 1, '2026-05-10 09:00:00', '2026-05-15', '2026-05-18 14:00:00',  'Returned', 2250.00,  'Returned 3 days late'),
  (5, 5, 2, '2026-06-10 09:00:00', '2026-06-13', '2026-06-13 16:00:00',  'Returned',  750.00,  'Tripod returned damaged'),
  (6, 6, 1, '2026-05-20 09:00:00', '2026-05-25', '2026-05-25 18:00:00',  'Returned',  750.00,  'Memory card not returned - reported lost'),
  (7, 2, 2, '2026-05-25 09:00:00', '2026-05-29', '2026-06-02 11:00:00',  'Returned',  400.00,  'Returned 4 days late, penalty waived'),
  (8, 3, 2, '2026-07-08 09:00:00', '2026-07-12', '2026-07-12 16:00:00',  'Returned', 4000.00,  'Returned on time; deposit not yet settled');

-- ---------------------------------------------------------------------
-- Rental_Items -- lines, checkout condition snapshots, frozen subtotals
-- ---------------------------------------------------------------------
INSERT INTO Rental_Items (rental_item_id, rental_id, inventory_id, daily_rate, checkout_condition, returned_at, return_condition, line_subtotal) VALUES
  (1, 1, 1,  1200.00, 'Excellent - no visible wear',       NULL,                  NULL,      6000.00),
  (2, 2, 2,  1100.00, 'Good condition',                    NULL,                  NULL,      7700.00),
  (3, 2, 5,   750.00, 'Good - minor scuff on lens hood',   NULL,                  NULL,      5250.00),
  (4, 3, 7,   300.00, 'Like new',                          '2026-06-05 17:00:00', 'Good',    1200.00),
  (5, 4, 6,   450.00, 'Good condition',                    '2026-05-18 14:00:00', 'Good',    2250.00),
  (6, 5, 11,  250.00, 'Good condition',                    '2026-06-13 16:00:00', 'Damaged',  750.00),
  (7, 6, 13,  150.00, 'New, sealed packaging',             '2026-05-25 18:00:00', 'Lost',     750.00),
  (8, 7, 14,  100.00, 'Good condition',                    '2026-06-02 11:00:00', 'Good',     400.00),
  (9, 8, 3,  1000.00, 'Good condition',                    '2026-07-12 16:00:00', 'Good',    4000.00);

-- ---------------------------------------------------------------------
-- Deposits -- 1:1 with rental; one shows a staff override note (rental 2)
--  Deposit 8 is the settlement queue's working state: its rental is back and
--  inspected, the money is still Held, and nothing blocks staff from resolving
--  it. Deposits 1 and 2 are Held against rentals still out, so they cannot be
--  resolved yet -- they are the queue's waiting room, not its work.
-- ---------------------------------------------------------------------
--  Deposit 6 is the shortfall case: the lost card's 6,500.00 replacement
--  charge outruns the 5,000.00 held, so forfeiting the whole deposit still
--  leaves 1,500.00 Outstanding against the customer. uncovered_amount and
--  uncovered_status are NULL together on every deposit the charges did not
--  outrun (chk_deposit_uncovered_pair).
INSERT INTO Deposits (deposit_id, rental_id, amount, status, refund_amount, method, resolved_at, uncovered_amount, uncovered_status, notes) VALUES
  (1, 1, 15000.00, 'Held',           NULL,    'Cash',  NULL,                  NULL,    NULL,          NULL),
  (2, 2, 23000.00, 'Held',           NULL,    'GCash', NULL,                  NULL,    NULL,          'Staff override: rounded up from computed 23,000.00 sum to cover combined high-value pair'),
  (3, 3,  3000.00, 'Full Refund',   3000.00, 'Cash',  '2026-06-05 17:15:00', NULL,    NULL,          'Returned on time, no damage'),
  (4, 4,  5000.00, 'Partial Refund',4550.00, 'Cash',  '2026-05-18 15:00:00', NULL,    NULL,          'Penalty of 450.00 deducted for 3 days late return'),
  (5, 5,  2000.00, 'Partial Refund',1500.00, 'Cash',  '2026-06-13 17:00:00', NULL,    NULL,          'Deducted 500.00 for tripod leg-lock damage'),
  (6, 6,  5000.00, 'Forfeited',     0.00,    'Cash',  '2026-05-25 18:30:00', 1500.00, 'Outstanding', 'Card not returned; 6,500.00 replacement charged, deposit forfeited against it'),
  (7, 7,  1000.00, 'Full Refund',  1000.00, 'GCash', '2026-06-02 11:30:00', NULL,    NULL,          'Late penalty waived as goodwill; deposit refunded in full'),
  (8, 8, 13000.00, 'Held',           NULL,    'Cash',  NULL,                  NULL,    NULL,          NULL);

-- ---------------------------------------------------------------------
-- Damage_Assessments -- the Damaged line (rental 5, line 6) and the Lost
--  line (rental 6, line 7). Every Lost line carries one: a unit that never
--  comes back must still say what it cost, or the forfeit that follows has
--  no basis on record.
--  Assessment 2 charges the card's 6,500.00 replacement_cost and repairs
--  nothing (0.00) -- there is no unit left to repair, which is why its
--  severity is 'Total Loss' and no maintenance log spawns from it.
-- ---------------------------------------------------------------------
INSERT INTO Damage_Assessments (assessment_id, rental_item_id, assessed_by, severity, description, repair_cost, charge_to_customer, assessed_at) VALUES
  (1, 6, 2, 'Moderate',   'Cracked leg-lock mechanism on one tripod leg, requires part replacement', 800.00, 500.00, '2026-06-13 16:30:00'),
  (2, 7, 1, 'Total Loss', 'Memory card not returned; customer reported it lost. Unit written off at replacement cost', 0.00, 6500.00, '2026-05-25 18:15:00');

-- ---------------------------------------------------------------------
-- Maintenance_Logs -- spawned (Corrective, Completed) + 2 standalone
-- ---------------------------------------------------------------------
INSERT INTO Maintenance_Logs (maintenance_id, inventory_id, assessment_id, maintenance_type, status, description, cost, performed_by, started_at, completed_at) VALUES
  (1, 11, 1,    'Corrective', 'Completed',   'Replaced cracked leg-lock mechanism',        800.00, 'Juan Cruz',                 '2026-06-13 17:00:00', '2026-06-16 12:00:00'),
  (2, 9,  NULL, 'Cleaning',   'In Progress', 'Routine cleaning and bulb inspection',         0.00, 'Juan Cruz',                 '2026-07-06 10:00:00', NULL),
  (3, 3,  NULL, 'Preventive', 'Completed',   'Sensor cleaning and firmware update',        500.00, 'Authorized Service Center', '2026-05-05 09:00:00', '2026-05-05 12:00:00');

-- ---------------------------------------------------------------------
-- Late_Penalties -- only for rentals RETURNED late (rental 4, rental 7)
--  penalty_amount is a GENERATED column -- never named/inserted directly
-- ---------------------------------------------------------------------
INSERT INTO Late_Penalties (penalty_id, rental_id, days_overdue, daily_penalty_rate, status, resolution_method, assessed_at) VALUES
  (1, 4, 3, 150.00, 'Resolved', 'Deposit Deduction', '2026-05-18 14:30:00'),
  (2, 7, 4, 150.00, 'Waived',   NULL,                 '2026-06-02 11:15:00');
