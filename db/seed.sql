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
DELETE FROM Maintenance_Events;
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
-- Customers -- 14 more (ids 7-20), giving the demo and test suite a
-- realistic customer base to search and filter across. APPEND ONLY: ids 1-6
-- above are untouched, several existing tests pin their exact field values
-- (e.g. customer 2 = Mark Villanueva). One inactive (15) alongside the
-- original inactive customer 6.
-- ---------------------------------------------------------------------
INSERT INTO Customers (customer_id, first_name, last_name, phone, email, address, gov_id_type, gov_id_last4, is_active) VALUES
  (7,  'Kristine',  'Manalo',        '09171234507', 'kristine.manalo@gmail.com',     'Blk 8 Lot 3, Sun Valley, Parañaque City',        'Driver''s License', '1123', 1),
  (8,  'Joseph',    'Bautista',      '09182345608', 'joseph.bautista@yahoo.com',      '22 Maginhawa St, Quezon City',                   'Passport',           '2234', 1),
  (9,  'Angeline',  'Santos',        '09193456709', 'angeline.santos@gmail.com',       '9 Legazpi St, Legazpi Village, Makati City',     'UMID',               '3345', 1),
  (10, 'Rafael',    'Domingo',       '09204567810', 'rafael.domingo@outlook.com',      '65 Del Pilar St, Lapu-Lapu City',                'Postal ID',          '4456', 1),
  (11, 'Michelle',  'Ocampo',        '09215678911', 'michelle.ocampo@gmail.com',        '31 J.P. Rizal St, Antipolo City',                'PhilHealth ID',      '5567', 1),
  (12, 'Vincent',   'Ramos',         '09226789012', 'vincent.ramos@gmail.com',          '4 Maharlika Highway, Cabanatuan City',           'SSS ID',             '6678', 1),
  (13, 'Bianca',    'Mercado',       '09271234513', 'bianca.mercado@yahoo.com',          '18 Gen. Luna St, Iloilo City',                   'PRC ID',             '7789', 1),
  (14, 'Gabriel',   'Castillo',      '09331234514', 'gabriel.castillo@gmail.com',        '2 Burgos St, Vigan City',                        'Voter''s ID',        '8890', 1),
  (15, 'Patricia',  'Navarro',       '09391234515', 'patricia.navarro@gmail.com',        '55 Luna St, Bacolod City',                       'Driver''s License', '9901', 0),
  (16, 'Enrico',    'Salazar',       '09471234516', 'enrico.salazar@outlook.com',        '11 Roxas Blvd, Cagayan de Oro City',             'National ID',        '1012', 1),
  (17, 'Jasmine',   'Del Rosario',   '09561234517', 'jasmine.delrosario@gmail.com',      '77 Mabini St, Zamboanga City',                   'Passport',           '2123', 1),
  (18, 'Nathaniel', 'Cruz',          '09631234518', 'nathaniel.cruz@gmail.com',          '40 Rizal Ave, Tacloban City',                    'UMID',               '3234', 1),
  (19, 'Samantha',  'Reyes',         '09751234519', 'samantha.reyes@yahoo.com',          '3 Hernan Cortes St, Mandaue City',               'Postal ID',          '4345', 1),
  (20, 'Christian', 'Aguilar',       '09771234520', 'christian.aguilar@gmail.com',       '26 Magsaysay Ave, General Santos City',          'Driver''s License', '5456', 1);

-- created_at defaults to the reseed moment, which would make the Customers
-- summary read "New this month: 20" after every reseed and flatten its
-- six-month intake chart into one bar. Spread sign-ups across the trailing
-- months instead (CURDATE-relative so the demo never goes stale): 1-6 are
-- the long-standing base, 7-16 arrived over the middle months, 17-20 are
-- recent. No test pins created_at, and the INSERT column lists above stay
-- untouched (several tests pin those rows' exact field values).
UPDATE Customers SET created_at = TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 150 DAY), '10:00:00') WHERE customer_id BETWEEN 1 AND 6;
UPDATE Customers SET created_at = TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 120 DAY), '10:00:00') WHERE customer_id IN (7, 8);
UPDATE Customers SET created_at = TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 95 DAY), '10:00:00')  WHERE customer_id IN (9, 10, 11);
UPDATE Customers SET created_at = TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 65 DAY), '10:00:00')  WHERE customer_id IN (12, 13);
UPDATE Customers SET created_at = TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 40 DAY), '10:00:00')  WHERE customer_id IN (14, 15, 16);
UPDATE Customers SET created_at = TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 12 DAY), '10:00:00')  WHERE customer_id IN (17, 18);
UPDATE Customers SET created_at = TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 2 DAY), '10:00:00')   WHERE customer_id IN (19, 20);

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
-- Inventory -- 26 more (ids 15-40), covering enough units to populate a full
-- spread of rental and availability states below. APPEND ONLY: ids 1-14
-- above are untouched (unit 9 is the report
-- suite's zero-activity canary, unit 11 the maintenance-cost anchor, unit
-- 13 the lost-serial trap -- none renumbered).
--  Availability plan: 7 Rented Out (match new Active/Overdue rentals 9-15),
--  1 Retired (matches the new Lost rental 22), 3 Under Maintenance (one
--  spawned from the new damage assessment on unit 35, one standalone, and
--  unit 38 held by the 'Awaiting Parts' log below), 15 Available (11 carry
--  closed-out rental history, 4 are plain unrented stock -- unit 37 is one of
--  them, and stays Available because its only log was CANCELLED).
-- ---------------------------------------------------------------------
INSERT INTO Inventory (inventory_id, category_id, serial_number, model, brand, daily_rate, deposit_amount, replacement_cost, availability, condition_notes, acquired_date) VALUES
  (15, 1, 'CN-R8-015',    'EOS R8',                        'Canon',       950.00, 12000.00, 115000.00, 'Rented Out',        'Excellent condition',              '2025-03-10'),
  (16, 2, 'TM1728-016',   '17-28mm f/2.8 Di III RXD',       'Tamron',      550.00,  6000.00,  55000.00, 'Rented Out',        'Good condition',                   '2025-02-14'),
  (17, 3, 'GDAD400-017',  'AD400Pro',                       'Godox',       550.00,  4500.00,  32000.00, 'Rented Out',        'Good condition',                   '2024-12-01'),
  (18, 4, 'MFBFGT-018',   'Befree GT XPRO',                 'Manfrotto',   220.00,  1800.00,  14000.00, 'Rented Out',        'Good condition',                   '2024-12-01'),
  (19, 1, 'FJ-XT5-019',   'X-T5',                           'Fujifilm',   1000.00, 13000.00, 120000.00, 'Rented Out',        'Excellent condition',              '2025-04-18'),
  (20, 2, 'FE24GM-020',   'FE 24mm f/1.4 GM',               'Sony',        650.00,  7500.00,  65000.00, 'Rented Out',        'Good condition',                   '2025-01-22'),
  (21, 3, 'NLFZ60-021',   'Forza 60',                       'Nanlite',     500.00,  4000.00,  28000.00, 'Rented Out',        'Good condition',                   '2025-01-22'),
  (22, 5, 'RDWGO2-022',   'Wireless GO II',                 'Rode',        250.00,  2500.00,  16000.00, 'Retired',           'Reported lost by customer',        '2024-09-05'),
  (23, 1, 'PN-S5M2-023',  'Lumix S5 II',                    'Panasonic',  1050.00, 13500.00, 130000.00, 'Available',         'Good condition',                   '2025-05-01'),
  (24, 2, 'RF50L-024',    'RF 50mm f/1.2L USM',             'Canon',       850.00, 10000.00,  95000.00, 'Available',         'Good condition',                   '2025-05-01'),
  (25, 3, 'PFB10P-025',   'B10 Plus',                       'Profoto',     900.00,  8000.00,  75000.00, 'Available',         'Good condition',                   '2024-10-15'),
  (26, 4, 'BNMACH3-026',  'Mach3 Tripod Kit',               'Benro',       230.00,  1900.00,  13000.00, 'Available',         'Good condition',                   '2024-10-15'),
  (27, 5, 'SDXP256-027',  'Extreme Pro 256GB SD',           'SanDisk',     180.00,  5500.00,   7000.00, 'Available',         'Good condition',                   '2025-06-01'),
  (28, 1, 'SY-A6700-028', 'Alpha A6700',                    'Sony',        850.00, 11000.00,  90000.00, 'Available',         'Good condition',                   '2025-06-01'),
  (29, 2, 'SG2470-029',   '24-70mm f/2.8 DG DN Art',        'Sigma',       600.00,  7000.00,  58000.00, 'Available',         'Good condition',                   '2025-02-01'),
  (30, 3, 'GDSL100-030',  'SL100W II',                      'Godox',       400.00,  3200.00,  18000.00, 'Available',         'Good condition',                   '2025-02-01'),
  (31, 4, 'JBGP5K-031',   'GorillaPod 5K',                  'Joby',        150.00,  1200.00,   6500.00, 'Available',         'Good condition',                   '2024-11-11'),
  (32, 5, 'ZMH5-032',     'H5 Handy Recorder',              'Zoom',        300.00,  3500.00,  17000.00, 'Available',         'Good condition',                   '2024-11-11'),
  (33, 1, 'NK-ZF-033',    'Zf',                             'Nikon',      1000.00, 13000.00, 110000.00, 'Available',         'Good condition',                   '2025-07-01'),
  (34, 2, 'NKZ2470-034',  'Nikkor Z 24-70mm f/2.8 S',       'Nikon',       700.00,  8500.00,  90000.00, 'Available',         'Good condition',                   '2025-07-01'),
  (35, 4, 'MF190X-035',   'MT190XPRO4 Tripod',              'Manfrotto',   220.00,  1800.00,  12500.00, 'Under Maintenance', 'Leg-lock mechanism being repaired', '2024-07-20'),
  (36, 1, 'CN-90D-036',   'EOS 90D',                        'Canon',       700.00,  9000.00,  65000.00, 'Under Maintenance', 'Scheduled for AF calibration',      '2024-06-15'),
  (37, 5, 'PDLEASH-037',  'Leash Camera Strap',             'Peak Design', 100.00,   900.00,   3500.00, 'Available',         'Good condition',                   '2025-03-01'),
  (38, 2, 'FE1635-038',   'FE 16-35mm f/2.8 GM II',         'Sony',        750.00,  8800.00,  88000.00, 'Under Maintenance', 'Autofocus motor intermittent',     '2025-03-01'),
  (39, 3, 'NW660RGB-039', '660 RGB LED',                    'Neewer',      300.00,  2500.00,   6000.00, 'Available',         'Good condition',                   '2025-03-01'),
  (40, 4, 'ULMT08-040',   'MT-08 Mini Tripod',              'Ulanzi',       90.00,   700.00,   2000.00, 'Available',         'Good condition',                   '2025-03-01');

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
-- Rentals -- more (ids 9-27) spread across every status, deliberately
-- never under customer_id 2
-- (rentals.test.js asserts customer 2 has exactly rentals [2, 7] via
-- GET /api/customers/2/rentals -- a third rental there would break that).
-- Every new line item is on a NEW unit (15-40) so no existing unit's
-- availability/history is disturbed.
--  9-12:  Active, not yet due (CURDATE()-relative, same reasoning as
--         rental 1 -- a fixed date would eventually go stale)
--  13-15: Overdue (fixed past dates, same convention as rental 2)
--  16-27: Returned -- 5 on-time Full Refund, 2 late/Resolved, 1
--         late/Waived, 1 damaged/Partial Refund (spawns Damage_Assessment
--         3 + Maintenance_Log 4), 1 Lost/Forfeited-with-shortfall (spawns
--         Damage_Assessment 4), 1 Held (settlement queue, like rental 8),
--         1 multi-item Full Refund
-- ---------------------------------------------------------------------
INSERT INTO Rentals (rental_id, customer_id, staff_id, rental_date, expected_return_date, actual_return_date, status, total_amount, notes) VALUES
  (9,  7,  1, TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 1 DAY), '09:00:00'), DATE_ADD(CURDATE(), INTERVAL 4 DAY), NULL, 'Active',   4750.00, NULL),
  (10, 8,  2, TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 2 DAY), '09:00:00'), DATE_ADD(CURDATE(), INTERVAL 2 DAY), NULL, 'Active',   2200.00, NULL),
  (11, 9,  1, TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 1 DAY), '09:00:00'), DATE_ADD(CURDATE(), INTERVAL 6 DAY), NULL, 'Active',   3850.00, NULL),
  (12, 10, 2, TIMESTAMP(CURDATE(),                                       '09:00:00'), DATE_ADD(CURDATE(), INTERVAL 3 DAY), NULL, 'Active',    660.00, NULL),
  (13, 11, 1, '2026-05-15 10:00:00', '2026-05-22', NULL, 'Overdue', 7000.00, NULL),
  (14, 12, 2, '2026-06-01 09:00:00', '2026-06-08', NULL, 'Overdue', 4550.00, NULL),
  (15, 13, 1, '2026-05-25 09:00:00', '2026-05-30', NULL, 'Overdue', 2500.00, NULL),
  (16, 14, 2, '2026-04-01 09:00:00', '2026-04-05', '2026-04-05 17:00:00', 'Returned', 4200.00, NULL),
  (17, 16, 1, '2026-03-10 09:00:00', '2026-03-13', '2026-03-13 15:00:00', 'Returned', 2550.00, NULL),
  (18, 17, 2, '2026-02-01 09:00:00', '2026-02-05', '2026-02-08 14:00:00', 'Returned', 3600.00, 'Returned 3 days late'),
  (19, 18, 1, '2026-01-10 09:00:00', '2026-01-14', '2026-01-19 10:00:00', 'Returned',  920.00, 'Returned 5 days late'),
  (20, 19, 2, '2025-12-01 09:00:00', '2025-12-05', '2025-12-09 11:00:00', 'Returned',  720.00, 'Returned 4 days late, penalty waived'),
  (21, 20, 1, '2026-06-01 09:00:00', '2026-06-05', '2026-06-05 16:00:00', 'Returned',  880.00, 'Tripod returned damaged'),
  (22, 3,  2, '2025-11-01 09:00:00', '2025-11-05', '2025-11-05 18:00:00', 'Returned', 1000.00, 'Wireless mic not returned - reported lost'),
  (23, 4,  2, '2026-07-01 09:00:00', '2026-07-05', '2026-07-05 16:00:00', 'Returned', 3400.00, 'Returned on time; deposit not yet settled'),
  (24, 5,  1, '2026-01-20 09:00:00', '2026-01-24', '2026-01-24 17:00:00', 'Returned', 2400.00, NULL),
  (25, 9,  2, '2026-02-15 09:00:00', '2026-02-19', '2026-02-19 15:00:00', 'Returned', 1600.00, NULL),
  (26, 10, 1, '2026-03-01 09:00:00', '2026-03-04', '2026-03-04 16:00:00', 'Returned', 1350.00, NULL),
  (27, 11, 2, '2026-04-20 09:00:00', '2026-04-24', '2026-04-24 16:00:00', 'Returned', 4000.00, NULL);
-- Ids 28-30 are deliberately unused: they held the Reserved/Cancelled demo
-- rows until ADR-0023 removed those statuses (no reservation/cancellation
-- workflow exists, so they were seed-only dead states). Rentals 31-33 below
-- keep their ids so nothing downstream renumbers.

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
-- Rental_Items -- 20 more (ids 10-29), lines for rentals 9-27 above.
-- ---------------------------------------------------------------------
INSERT INTO Rental_Items (rental_item_id, rental_id, inventory_id, daily_rate, checkout_condition, returned_at, return_condition, line_subtotal) VALUES
  (10, 9,  15,  950.00, 'Excellent condition',                NULL,                  NULL,      4750.00),
  (11, 10, 16,  550.00, 'Good condition',                     NULL,                  NULL,      2200.00),
  (12, 11, 17,  550.00, 'Good condition',                     NULL,                  NULL,      3850.00),
  (13, 12, 18,  220.00, 'Good condition',                     NULL,                  NULL,       660.00),
  (14, 13, 19, 1000.00, 'Excellent condition',                NULL,                  NULL,      7000.00),
  (15, 14, 20,  650.00, 'Good condition',                     NULL,                  NULL,      4550.00),
  (16, 15, 21,  500.00, 'Good condition',                     NULL,                  NULL,      2500.00),
  (17, 16, 23, 1050.00, 'Good condition',                     '2026-04-05 17:00:00', 'Good',    4200.00),
  (18, 17, 24,  850.00, 'Good condition',                     '2026-03-13 15:00:00', 'Good',    2550.00),
  (19, 18, 25,  900.00, 'Good condition',                     '2026-02-08 14:00:00', 'Good',    3600.00),
  (20, 19, 26,  230.00, 'Good condition',                     '2026-01-19 10:00:00', 'Good',     920.00),
  (21, 20, 27,  180.00, 'New, sealed packaging',               '2025-12-09 11:00:00', 'Good',     720.00),
  (22, 21, 35,  220.00, 'Good condition',                     '2026-06-05 16:00:00', 'Damaged',  880.00),
  (23, 22, 22,  250.00, 'New, sealed packaging',               '2025-11-05 18:00:00', 'Lost',    1000.00),
  (24, 23, 28,  850.00, 'Good condition',                     '2026-07-05 16:00:00', 'Good',    3400.00),
  (25, 24, 29,  600.00, 'Good condition',                     '2026-01-24 17:00:00', 'Good',    2400.00),
  (26, 25, 30,  400.00, 'Good condition',                     '2026-02-19 15:00:00', 'Good',    1600.00),
  (27, 26, 31,  150.00, 'Good condition',                     '2026-03-04 16:00:00', 'Good',     450.00),
  (28, 26, 32,  300.00, 'Good condition',                     '2026-03-04 16:00:00', 'Good',     900.00),
  (29, 27, 33, 1000.00, 'Excellent condition',                '2026-04-24 16:00:00', 'Good',    4000.00);

-- ---------------------------------------------------------------------
-- Deposits -- 1:1 with rental; one shows a staff override note (rental 2)
--  Deposit 8 is the settlement queue's working state: its rental is back and
--  inspected, the money is still Held, and nothing blocks staff from resolving
--  it. Deposits 1 and 2 are Held against rentals still out, so they cannot be
--  resolved yet -- they are the queue's waiting room, not its work.
--
--  collection_method/reference_no (money IN, at checkout) and
--  refund_method/refund_reference_no (money OUT, at resolution) are separate
--  pairs (ADR-0020). Migration from the old single `method` column, by what
--  each row actually represents:
--   - Held rows: `method` was always the collection method (never resolved,
--     never overwritten) -> collection_method; refund pair stays NULL.
--   - Full/Partial Refund rows: the old `method` was overwritten by the old
--     resolve() to describe the REFUND -> becomes refund_method. Each also
--     gets a plausible collection_method: where a reference_no already
--     exists, collection_method is GCash to stay paired with it (deposits
--     7/17/20/25/27); every other refunded row picks Cash. Every GCash
--     refund_method below also gets a fresh refund_reference_no (deposits
--     7/17/20/25/27) so the new column carries real demo data and no GCash
--     method sits without its reference in either direction.
--   - Forfeited rows (6, 22): collection_method keeps the real collection
--     fact (Cash); refund_method/refund_reference_no are NULL -- nothing was
--     ever paid out, resolving the inconsistency where the old seed named a
--     refund method on a forfeiture the code always wrote NULL for.
-- ---------------------------------------------------------------------
--  Deposit 6 is the shortfall case: the lost card's 6,500.00 replacement
--  charge outruns the 5,000.00 held, so forfeiting the whole deposit still
--  leaves 1,500.00 Outstanding against the customer. uncovered_amount and
--  uncovered_status are NULL together on every deposit the charges did not
--  outrun (chk_deposit_uncovered_pair).
INSERT INTO Deposits (deposit_id, rental_id, amount, status, refund_amount, collection_method, reference_no, refund_method, refund_reference_no, resolved_at, uncovered_amount, uncovered_status, balance_method, balance_reference_no, notes) VALUES
  (1, 1, 15000.00, 'Held',           NULL,    'Cash',  NULL,                NULL,    NULL,                        NULL,                  NULL,    NULL,          NULL, NULL, NULL),
  (2, 2, 23000.00, 'Held',           NULL,    'GCash', 'GCASH-2026-000002', NULL,    NULL,                        NULL,                  NULL,    NULL,          NULL, NULL, 'Staff override: rounded up from computed 23,000.00 sum to cover combined high-value pair'),
  (3, 3,  3000.00, 'Full Refund',   3000.00, 'Cash',  NULL,                'Cash',  NULL,                        '2026-06-05 17:15:00', NULL,    NULL,          NULL, NULL, 'Returned on time, no damage'),
  (4, 4,  5000.00, 'Partial Refund',4550.00, 'Cash',  NULL,                'Cash',  NULL,                        '2026-05-18 15:00:00', NULL,    NULL,          NULL, NULL, 'Penalty of 450.00 deducted for 3 days late return'),
  (5, 5,  2000.00, 'Partial Refund',1500.00, 'Cash',  NULL,                'Cash',  NULL,                        '2026-06-13 17:00:00', NULL,    NULL,          NULL, NULL, 'Deducted 500.00 for tripod leg-lock damage'),
  (6, 6,  5000.00, 'Forfeited',     0.00,    'Cash',  NULL,                NULL,    NULL,                        '2026-05-25 18:30:00', 1500.00, 'Outstanding', NULL, NULL, 'Card not returned; 6,500.00 replacement charged, deposit forfeited against it'),
  (7, 7,  1000.00, 'Full Refund',  1000.00, 'GCash', 'GCASH-2026-000007', 'GCash', 'GCASH-REFUND-2026-000007', '2026-06-02 11:30:00', NULL,    NULL,          NULL, NULL, 'Late penalty waived as goodwill; deposit refunded in full'),
  (8, 8, 13000.00, 'Held',           NULL,    'Cash',  NULL,                NULL,    NULL,                        NULL,                  NULL,    NULL,          NULL, NULL, NULL);

-- ---------------------------------------------------------------------
-- Deposits -- 19 more (ids 9-27), 1:1 with rentals 9-27.
-- ---------------------------------------------------------------------
INSERT INTO Deposits (deposit_id, rental_id, amount, status, refund_amount, collection_method, reference_no, refund_method, refund_reference_no, resolved_at, uncovered_amount, uncovered_status, balance_method, balance_reference_no, notes) VALUES
  (9,  9,  12000.00, 'Held',           NULL,     'Cash',  NULL,                NULL,    NULL,                        NULL,                  NULL,     NULL,          NULL, NULL, NULL),
  (10, 10,  6000.00, 'Held',           NULL,     'GCash', 'GCASH-2026-000010', NULL,    NULL,                        NULL,                  NULL,     NULL,          NULL, NULL, NULL),
  (11, 11,  4500.00, 'Held',           NULL,     'Cash',  NULL,                NULL,    NULL,                        NULL,                  NULL,     NULL,          NULL, NULL, NULL),
  (12, 12,  1800.00, 'Held',           NULL,     'GCash', 'GCASH-2026-000012', NULL,    NULL,                        NULL,                  NULL,     NULL,          NULL, NULL, NULL),
  (13, 13, 13000.00, 'Held',           NULL,     'Cash',  NULL,                NULL,    NULL,                        NULL,                  NULL,     NULL,          NULL, NULL, NULL),
  (14, 14,  7500.00, 'Held',           NULL,     'GCash', 'GCASH-2026-000014', NULL,    NULL,                        NULL,                  NULL,     NULL,          NULL, NULL, NULL),
  (15, 15,  4000.00, 'Held',           NULL,     'Cash',  NULL,                NULL,    NULL,                        NULL,                  NULL,     NULL,          NULL, NULL, NULL),
  (16, 16, 13500.00, 'Full Refund', 13500.00,     'Cash',  NULL,                'Cash',  NULL,                        '2026-04-05 17:15:00', NULL,     NULL,          NULL, NULL, 'Returned on time, no damage'),
  (17, 17, 10000.00, 'Full Refund', 10000.00,     'GCash', 'GCASH-2026-000017', 'GCash', 'GCASH-REFUND-2026-000017', '2026-03-13 15:15:00', NULL,     NULL,          NULL, NULL, 'Returned on time, no damage'),
  (18, 18,  8000.00, 'Partial Refund',7550.00,    'Cash',  NULL,                'Cash',  NULL,                        '2026-02-08 14:30:00', NULL,     NULL,          NULL, NULL, 'Penalty of 450.00 deducted for 3 days late return'),
  (19, 19,  1900.00, 'Partial Refund',1150.00,    'Cash',  NULL,                'Cash',  NULL,                        '2026-01-19 10:30:00', NULL,     NULL,          NULL, NULL, 'Penalty of 750.00 deducted for 5 days late return'),
  (20, 20,  5500.00, 'Full Refund',  5500.00,     'GCash', 'GCASH-2026-000020', 'GCash', 'GCASH-REFUND-2026-000020', '2025-12-09 11:15:00', NULL,     NULL,          NULL, NULL, 'Late penalty waived as goodwill; deposit refunded in full'),
  (21, 21,  1800.00, 'Partial Refund',1300.00,    'Cash',  NULL,                'Cash',  NULL,                        '2026-06-05 16:30:00', NULL,     NULL,          NULL, NULL, 'Deducted 500.00 for tripod leg-lock damage'),
  (22, 22,  2500.00, 'Forfeited',     0.00,       'Cash',  NULL,                NULL,    NULL,                        '2025-11-05 18:30:00', 13500.00, 'Outstanding', NULL, NULL, 'Wireless mic not returned; 16,000.00 replacement charged, deposit forfeited against it'),
  (23, 23, 11000.00, 'Held',           NULL,     'Cash',  NULL,                NULL,    NULL,                        NULL,                  NULL,     NULL,          NULL, NULL, NULL),
  (24, 24,  7000.00, 'Full Refund',  7000.00,     'Cash',  NULL,                'Cash',  NULL,                        '2026-01-24 17:15:00', NULL,     NULL,          NULL, NULL, 'Returned on time, no damage'),
  (25, 25,  3200.00, 'Full Refund',  3200.00,     'GCash', 'GCASH-2026-000025', 'GCash', 'GCASH-REFUND-2026-000025', '2026-02-19 15:15:00', NULL,     NULL,          NULL, NULL, 'Returned on time, no damage'),
  (26, 26,  4700.00, 'Full Refund',  4700.00,     'Cash',  NULL,                'Cash',  NULL,                        '2026-03-04 16:15:00', NULL,     NULL,          NULL, NULL, 'Returned on time, no damage'),
  (27, 27, 13000.00, 'Full Refund', 13000.00,     'GCash', 'GCASH-2026-000027', 'GCash', 'GCASH-REFUND-2026-000027', '2026-04-24 16:15:00', NULL,     NULL,          NULL, NULL, 'Returned on time, no damage');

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
-- Damage_Assessments -- 2 more (ids 3-4): the new Damaged line (rental 21,
-- line 22, unit 35 -- still Under Maintenance, matching an open
-- Maintenance_Log below)
-- and the new Lost line (rental 22, line 23, unit 22 -- Retired).
-- ---------------------------------------------------------------------
INSERT INTO Damage_Assessments (assessment_id, rental_item_id, assessed_by, severity, description, repair_cost, charge_to_customer, assessed_at) VALUES
  (3, 22, 2, 'Moderate',   'Tripod leg-lock mechanism damaged during shoot, requires part replacement', 700.00, 500.00, '2026-06-05 16:30:00'),
  (4, 23, 1, 'Total Loss', 'Wireless microphone transmitter not returned; customer reported it lost. Unit written off at replacement cost', 0.00, 16000.00, '2025-11-05 18:15:00');

-- ---------------------------------------------------------------------
-- Maintenance_Logs -- spawned (Corrective, Completed) + 2 standalone
--
-- estimated_cost / actual_cost between them cover every state the UI has to
-- render, so each one is reachable without creating a log first:
--   log 1  quoted 800.00, billed 950.00  -- an overrun; a spawned log's
--          estimate is its assessment's repair_cost (assessment 1 = 800.00)
--   log 2  quoted, not yet billed        -- open work with a price on it
--   log 3  quoted and billed identically -- came in on quote
-- ---------------------------------------------------------------------
-- created_at is written explicitly, not left to CURRENT_TIMESTAMP: the stage
-- tracker shows a log's creation event beside its Created field, and a
-- default would stamp every seeded log with the day the seed was last run --
-- rendering a job "created" days AFTER the events that moved it.
INSERT INTO Maintenance_Logs (maintenance_id, inventory_id, assessment_id, maintenance_type, status, description, estimated_cost, actual_cost, performed_by, started_at, completed_at, created_at) VALUES
  (1, 11, 1,    'Corrective', 'Completed',   'Replaced cracked leg-lock mechanism',        800.00,  950.00, 'Juan Cruz',                 '2026-06-13 17:00:00', '2026-06-16 12:00:00', '2026-06-13 16:45:00'),
  (2, 9,  NULL, 'Cleaning',   'In Progress', 'Routine cleaning and bulb inspection',       350.00,    NULL, 'Juan Cruz',                 '2026-07-06 10:00:00', NULL,                  '2026-07-06 09:00:00'),
  (3, 3,  NULL, 'Preventive', 'Completed',   'Sensor cleaning and firmware update',        500.00,  500.00, 'Authorized Service Center', '2026-05-05 09:00:00', '2026-05-05 12:00:00', '2026-05-05 08:00:00');

-- ---------------------------------------------------------------------
-- Maintenance_Logs -- 2 more (ids 4-5). Log 4 is spawned from
-- Damage_Assessment 3 and is still open
-- (In Progress) -- unit 35 is genuinely Under Maintenance right now, unlike
-- unit 11's log 1 above which already completed and reverted. Log 5 is a
-- standalone Scheduled log (no assessment_id), same pattern as log 2.
--
-- Log 5 carries NO estimate (both costs NULL) -- it is the "Awaiting quote"
-- state, the one a Scheduled log normally starts in, and the reason
-- estimated_cost is nullable rather than defaulting to 0.00: nothing has been
-- priced yet, which is not the same claim as "this job is free".
-- ---------------------------------------------------------------------
INSERT INTO Maintenance_Logs (maintenance_id, inventory_id, assessment_id, maintenance_type, status, description, estimated_cost, actual_cost, performed_by, started_at, completed_at, created_at) VALUES
  (4, 35, 3,    'Corrective',  'In Progress', 'Repairing damaged leg-lock mechanism',            700.00, NULL, 'Juan Cruz', '2026-06-05 17:00:00', NULL, '2026-06-05 16:35:00'),
  (5, 36, NULL, 'Calibration', 'Scheduled',   'Scheduled autofocus calibration and firmware check', NULL, NULL, NULL,        NULL,                  NULL, '2026-07-10 09:00:00');

-- ---------------------------------------------------------------------
-- Maintenance_Logs -- 2 more (ids 6-7) covering the stages the three
-- original statuses never reached, so the stage tracker and the compact
-- "step N of 6" cell both have something to show on a fresh seed.
--
-- Log 6 sits mid-pipeline at 'Awaiting Parts' on unit 38, which the
-- Inventory block above therefore seeds 'Under Maintenance' -- the standing
-- invariant is that a unit with ANY open log is held.
--
-- Log 7 is 'Cancelled' on unit 37, and unit 37 is seeded 'Available'. That
-- pairing IS the documentation for the rule: cancelling releases the unit
-- exactly as completing does, because the work is over either way. It also
-- carries no completed_at -- a cancelled job never completed -- and no
-- actual_cost, since nothing was spent.
--
-- Units 37 and 38 were picked because nothing else touches them: both are
-- unreferenced by any test fixture, so holding one of them Under Maintenance
-- cannot collide with a checkout suite (unit 39, the other free unit, is
-- checked out by rentals.test.js).
-- ---------------------------------------------------------------------
INSERT INTO Maintenance_Logs (maintenance_id, inventory_id, assessment_id, maintenance_type, status, description, estimated_cost, actual_cost, performed_by, started_at, completed_at, created_at) VALUES
  (6, 38, NULL, 'Corrective', 'Awaiting Parts', 'Autofocus motor intermittent; replacement part on order from supplier', 2400.00, NULL, 'Authorized Service Center', '2026-07-14 11:00:00', NULL, '2026-07-13 15:00:00'),
  (7, 37, NULL, 'Cleaning',   'Cancelled',      'Deep clean scheduled in error -- unit was already cleaned at return',      NULL, NULL, NULL,                        NULL,                  NULL, '2026-07-15 10:00:00');

-- ---------------------------------------------------------------------
-- Maintenance_Events -- the stage history behind the seven logs above.
--
-- Every log gets a creation event (from_stage NULL) plus one row per move
-- since, and the timestamps agree with the log's own started_at /
-- completed_at -- the tracker reads both, so a seed where they disagreed
-- would render a history that contradicts the badge beside it.
--
-- Logs 1 and 3 skipped stages on their way to Completed, which is legal and
-- deliberate here: the tracker has to show a skipped stage differently from
-- one that was worked, and without a seeded example that rendering is only
-- reachable by hand.
-- ---------------------------------------------------------------------
INSERT INTO Maintenance_Events (maintenance_id, from_stage, to_stage, note, recorded_by, recorded_at) VALUES
  -- Log 1 (unit 11): booked in from the damage assessment, worked, closed.
  (1, NULL,          'Scheduled',      'Spawned from damage assessment 1',                       2, '2026-06-13 16:45:00'),
  (1, 'Scheduled',   'In Progress',    'Part in stock, starting repair',                         2, '2026-06-13 17:00:00'),
  (1, 'In Progress', 'Completed',      'Leg-lock replaced and tested; part cost above quote',    2, '2026-06-16 12:00:00'),
  -- Log 2 (unit 9): open, currently mid-repair.
  (2, NULL,          'Scheduled',      'Routine cleaning booked',                                2, '2026-07-06 09:00:00'),
  (2, 'Scheduled',   'In Progress',    'Bench free, starting clean',                             2, '2026-07-06 10:00:00'),
  -- Log 3 (unit 3): straight from booked to done -- a same-visit service.
  (3, NULL,          'Scheduled',      'Annual preventive service booked with the service centre', 1, '2026-05-05 08:00:00'),
  (3, 'Scheduled',   'Completed',      'Sensor cleaned and firmware updated in one visit',         1, '2026-05-05 12:00:00'),
  -- Log 4 (unit 35): spawned from assessment 3, still being repaired.
  (4, NULL,          'Scheduled',      'Spawned from damage assessment 3',                       2, '2026-06-05 16:35:00'),
  (4, 'Scheduled',   'In Progress',    'Replacement leg-lock fitted, reassembling',              2, '2026-06-05 17:00:00'),
  -- Log 5 (unit 36): booked only; nothing has happened yet.
  (5, NULL,          'Scheduled',      'Autofocus calibration booked for next service window',   1, '2026-07-10 09:00:00'),
  -- Log 6 (unit 38): the mid-pipeline example -- diagnosed, now waiting on a part.
  (6, NULL,             'Scheduled',      'Reported by staff after a customer complaint',       1, '2026-07-13 15:00:00'),
  (6, 'Scheduled',      'Diagnosing',     'Sent to the service centre for assessment',          1, '2026-07-14 11:00:00'),
  (6, 'Diagnosing',     'Awaiting Parts', 'Autofocus motor confirmed faulty; part ordered',     1, '2026-07-16 14:20:00'),
  -- Log 7 (unit 37): cancelled before any work -- note records why.
  (7, NULL,          'Scheduled',      'Deep clean booked',                                      2, '2026-07-15 10:00:00'),
  (7, 'Scheduled',   'Cancelled',      'Unit was already cleaned at return; booking duplicated', 2, '2026-07-15 16:40:00');

-- ---------------------------------------------------------------------
-- Late_Penalties -- only for rentals RETURNED late (rental 4, rental 7)
--  penalty_amount is a GENERATED column -- never named/inserted directly
-- ---------------------------------------------------------------------
-- resolved_by/resolved_at are required on any decided penalty
-- (chk_penalty_resolution_stamp); waive_reason is required on 'Waived' and
-- forbidden otherwise (chk_penalty_waive_reason). Every Waived row is
-- attributed to staff 1 (the Administrator) because waiving is admin-only.
INSERT INTO Late_Penalties (penalty_id, rental_id, days_overdue, daily_penalty_rate, status, resolution_method, payment_method, reference_no, assessed_at, resolved_by, resolved_at, waive_reason) VALUES
  (1, 4, 3, 150.00, 'Resolved', 'Deposit Deduction', NULL, NULL, '2026-05-18 14:30:00', 2, '2026-05-18 15:00:00', NULL),
  (2, 7, 4, 150.00, 'Waived',   NULL,                NULL, NULL, '2026-06-02 11:15:00', 1, '2026-06-02 11:40:00', 'Return delayed by the Feb 28 storm closure — waived as goodwill for a long-standing customer.');

-- ---------------------------------------------------------------------
-- Late_Penalties -- 3 more (ids 3-5): the two new late/Resolved returns
-- (rentals 18, 19) and the new
-- late/Waived return (rental 20).
-- ---------------------------------------------------------------------
INSERT INTO Late_Penalties (penalty_id, rental_id, days_overdue, daily_penalty_rate, status, resolution_method, payment_method, reference_no, assessed_at, resolved_by, resolved_at, waive_reason) VALUES
  (3, 18, 3, 150.00, 'Resolved', 'Deposit Deduction', NULL, NULL, '2026-02-08 14:30:00', 2, '2026-02-08 15:10:00', NULL),
  (4, 19, 5, 150.00, 'Resolved', 'Deposit Deduction', NULL, NULL, '2026-01-19 10:30:00', 2, '2026-01-19 11:05:00', NULL),
  (5, 20, 4, 150.00, 'Waived',   NULL,                NULL, NULL, '2025-12-09 11:15:00', 1, '2025-12-09 12:00:00', 'Equipment fault on our side delayed the shoot; the overrun was not the customer''s doing.');

-- ---------------------------------------------------------------------
-- Rentals 31-33 -- the three settlement/summary states the seed lacked,
-- so every list-page summary card and dashboard attention class has live
-- rows to show. All three are penalty-driven (no new damage/lost lines,
-- so no unit leaves 'Available'); units 34/37/40 were previously unused
-- by any rental and return 'Good'. Never customer 2 (see the note above
-- rentals 9-30).
--  31: Returned 2 days late, penalty still PENDING, deposit still Held --
--      the "Penalty pending" attention class and an `unsettled` slice row.
--  32: Returned 8 days late; the 1,200.00 penalty outran a staff-reduced
--      400.00 deposit -> Forfeited with an 800.00 shortfall the customer
--      then PAID in cash (uncovered_status 'Paid' + balance_method).
--  33: Returned 12 days late; the 1,800.00 penalty outran the 600.00
--      deposit -> Forfeited with a 1,200.00 shortfall management WROTE
--      OFF (uncovered_status 'Written Off', balance pair NULL -- nothing
--      was collected, chk_deposit_uncovered_pair still satisfied).
-- ---------------------------------------------------------------------
INSERT INTO Rentals (rental_id, customer_id, staff_id, rental_date, expected_return_date, actual_return_date, status, total_amount, notes) VALUES
  (31, 16, 1, '2026-07-05 09:00:00', '2026-07-08', '2026-07-10 15:00:00', 'Returned', 2100.00, 'Returned 2 days late; penalty not yet decided'),
  (32, 17, 2, '2026-06-15 09:00:00', '2026-06-18', '2026-06-26 11:00:00', 'Returned',  300.00, 'Returned 8 days late'),
  (33, 18, 1, '2026-05-01 09:00:00', '2026-05-04', '2026-05-16 10:00:00', 'Returned',  270.00, 'Returned 12 days late');

INSERT INTO Rental_Items (rental_item_id, rental_id, inventory_id, daily_rate, checkout_condition, returned_at, return_condition, line_subtotal) VALUES
  (30, 31, 34, 700.00, 'Good condition', '2026-07-10 15:00:00', 'Good', 2100.00),
  (31, 32, 37, 100.00, 'Good condition', '2026-06-26 11:00:00', 'Good',  300.00),
  (32, 33, 40,  90.00, 'Good condition', '2026-05-16 10:00:00', 'Good',  270.00);

--  Deposits 29/30 are the small-deposit shortfall pair: both carry the
--  staff-override note pattern deposit 2 established, since the suggested
--  deposit would normally have covered these penalties.
INSERT INTO Deposits (deposit_id, rental_id, amount, status, refund_amount, collection_method, reference_no, refund_method, refund_reference_no, resolved_at, uncovered_amount, uncovered_status, balance_method, balance_reference_no, notes) VALUES
  (28, 31, 3500.00, 'Held',      NULL, 'Cash',  NULL,                NULL, NULL, NULL,                  NULL,    NULL,          NULL,   NULL, NULL),
  (29, 32,  400.00, 'Forfeited', 0.00, 'Cash',  NULL,                NULL, NULL, '2026-06-26 11:45:00',  800.00, 'Paid',        'Cash', NULL, 'Staff override: reduced deposit; late penalty of 1,200.00 outran it, 800.00 balance paid in cash'),
  (30, 33,  600.00, 'Forfeited', 0.00, 'GCash', 'GCASH-2026-000033', NULL, NULL, '2026-05-16 10:45:00', 1200.00, 'Written Off', NULL,   NULL, 'Staff override: reduced deposit; late penalty of 1,800.00 outran it, 1,200.00 balance written off');

INSERT INTO Late_Penalties (penalty_id, rental_id, days_overdue, daily_penalty_rate, status, resolution_method, payment_method, reference_no, assessed_at, resolved_by, resolved_at, waive_reason) VALUES
  (6, 31,  2, 150.00, 'Pending',  NULL,                NULL, NULL, '2026-07-10 15:30:00', NULL, NULL, NULL),
  (7, 32,  8, 150.00, 'Resolved', 'Deposit Deduction', NULL, NULL, '2026-06-26 11:30:00', 2, '2026-06-26 12:00:00', NULL),
  (8, 33, 12, 150.00, 'Resolved', 'Deposit Deduction', NULL, NULL, '2026-05-16 10:30:00', 2, '2026-05-16 11:15:00', NULL);
