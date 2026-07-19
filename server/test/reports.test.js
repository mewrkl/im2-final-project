import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

let admin;
let staff;

// Wide seed window (structure.md/ADR-0010's demo range) — used only for
// presence-by-id / shape assertions against fixed seed rows that no other
// test file mutates. Never used for aggregate-equality assertions: vitest
// runs test files in parallel against one shared DB, and other files freely
// create Rentals/Deposits/Late_Penalties dated "today" (2026-07-08), which
// also falls inside this window.
const SEED_START = '2026-05-01';
const SEED_END = '2026-07-31';

// Narrow, unique, far-past window that no other test file touches — inside
// it, our fixture rows are effectively private, so filter/boundary/flip
// assertions can be exact.
const FIXTURE_START = '2020-04-01';
const FIXTURE_END = '2020-04-30';

const UNIT_IDS = {};
const rentalIds = {};

function ymd(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

beforeAll(async () => {
  admin = request.agent(app);
  const adminRes = await admin.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  expect(adminRes.status).toBe(200);

  staff = request.agent(app);
  const staffRes = await staff.post('/api/auth/login').send({ username: 'jcruz', password: 'staff123' });
  expect(staffRes.status).toBe(200);

  // Dedicated Available units (not seeded, not touched by any other file's
  // checkout flow) so the fixture rentals below are fully isolated.
  const specs = [
    ['unitA', 1], // category 1, Camera Bodies
    ['unitOther', 2], // category 2, Lenses — never rented, used only as an "other" id
    ['unitC', 3], // category 3, Lighting Equipment
  ];
  for (const [name, categoryId] of specs) {
    const [result] = await pool.query(
      `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, deposit_amount, acquired_date)
       VALUES (?, ?, 'Reports Test Unit', 'Test Brand', 100.00, 500.00, '2026-01-01')`,
      [categoryId, `REPORTS-TEST-${name}-${Date.now()}`]
    );
    UNIT_IDS[name] = result.insertId;
  }

  // Rental A: customer 1, unitA, backdated into the fixture window with a
  // far-future expected return date so it never flips to Overdue — rows not
  // under test for the flip must use future expected dates, because any
  // report request may run the lazy Active->Overdue update (ADR-0009).
  const rentalA = await admin.post('/api/rentals').send({
    customer_id: 1,
    items: [{ inventory_id: UNIT_IDS.unitA }],
    expected_return_date: ymd(3),
    deposit_method: 'Cash',
  });
  expect(rentalA.status).toBe(201);
  rentalIds.A = rentalA.body.rental_id;
  await pool.query(`UPDATE Rentals SET rental_date = '2020-04-15 09:00:00', expected_return_date = '2035-01-01' WHERE rental_id = ?`, [
    rentalIds.A,
  ]);

  // Rental B: customer 5, unitC, backdated with a past expected_return_date
  // — the dedicated markOverdue-effect fixture. Customer 5 (not 2) is
  // deliberate: rentals.test.js asserts customer 2's rentals include ids
  // 2 and 7 via GET /api/customers/2/rentals (presence-by-id, not an exact
  // count), so this file still avoids adding rentals under that customer
  // to keep that fixture's story simple.
  const rentalB = await admin.post('/api/rentals').send({
    customer_id: 5,
    items: [{ inventory_id: UNIT_IDS.unitC }],
    expected_return_date: ymd(3),
    deposit_method: 'Cash',
  });
  expect(rentalB.status).toBe(201);
  rentalIds.B = rentalB.body.rental_id;
  await pool.query(`UPDATE Rentals SET rental_date = '2020-04-05 09:00:00', expected_return_date = '2020-04-08' WHERE rental_id = ?`, [
    rentalIds.B,
  ]);
});

afterAll(async () => {
  const ids = Object.values(rentalIds);
  if (ids.length > 0) {
    await pool.query('DELETE FROM Late_Penalties WHERE rental_id IN (?)', [ids]);
    await pool.query('DELETE FROM Deposits WHERE rental_id IN (?)', [ids]);
    await pool.query('DELETE FROM Rentals WHERE rental_id IN (?)', [ids]);
  }
  await pool.query('DELETE FROM Inventory WHERE inventory_id IN (?)', [Object.values(UNIT_IDS)]);
  await sessionStore.close();
  await pool.end();
});

const ENDPOINTS = [
  '/api/reports/rental-history',
  '/api/reports/equipment-utilization',
  '/api/reports/deposit-summary',
  '/api/reports/maintenance-cost',
  '/api/reports/penalty-collection',
  '/api/reports/revenue-by-day',
];

describe('RBAC', () => {
  it('unauthenticated -> 401 on all five', async () => {
    const results = await Promise.all(
      ENDPOINTS.map((path) => request(app).get(`${path}?start=${SEED_START}&end=${SEED_END}`))
    );
    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });

  it('Staff session -> 403 on all five', async () => {
    const results = await Promise.all(
      ENDPOINTS.map((path) => staff.get(`${path}?start=${SEED_START}&end=${SEED_END}`))
    );
    for (const res of results) {
      expect(res.status).toBe(403);
      expect(res.body.error).toBeTruthy();
    }
  });
});

describe('validation', () => {
  it('missing start -> 400', async () => {
    const res = await admin.get(`/api/reports/rental-history?end=${SEED_END}`);
    expect(res.status).toBe(400);
  });

  it('missing end -> 400', async () => {
    const res = await admin.get(`/api/reports/rental-history?start=${SEED_START}`);
    expect(res.status).toBe(400);
  });

  it('malformed date -> 400', async () => {
    const res = await admin.get(`/api/reports/rental-history?start=2026-13-40&end=${SEED_END}`);
    expect(res.status).toBe(400);
  });

  it('junk date string -> 400', async () => {
    const res = await admin.get(`/api/reports/rental-history?start=junk&end=${SEED_END}`);
    expect(res.status).toBe(400);
  });

  it('start > end -> 400', async () => {
    const res = await admin.get(`/api/reports/rental-history?start=${SEED_END}&end=${SEED_START}`);
    expect(res.status).toBe(400);
  });

  it('junk customer/category/unit -> 400 each', async () => {
    const base = `/api/reports/rental-history?start=${SEED_START}&end=${SEED_END}`;
    const results = await Promise.all([
      admin.get(`${base}&customer=abc`),
      admin.get(`${base}&category=abc`),
      admin.get(`${base}&unit=abc`),
      admin.get(`${base}&customer=-1`),
    ]);
    for (const res of results) {
      expect(res.status).toBe(400);
    }
  });

  it('unknown customer/category/unit ids -> 200 + empty rows (no 404)', async () => {
    const base = `/api/reports/rental-history?start=${SEED_START}&end=${SEED_END}`;
    const [byCustomer, byCategory, byUnit] = await Promise.all([
      admin.get(`${base}&customer=999999`),
      admin.get(`${base}&category=999999`),
      admin.get(`${base}&unit=999999`),
    ]);
    for (const res of [byCustomer, byCategory, byUnit]) {
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    }
  });

  it('missing start -> 400 on the other five endpoints too', async () => {
    const others = ENDPOINTS.filter((p) => p !== '/api/reports/rental-history');
    const results = await Promise.all(others.map((path) => admin.get(`${path}?end=${SEED_END}`)));
    for (const res of results) {
      expect(res.status).toBe(400);
    }
  });
});

describe('shape', () => {
  it('equipment-utilization -> {perUnit, perCategory} arrays', async () => {
    const res = await admin.get(`/api/reports/equipment-utilization?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.perUnit)).toBe(true);
    expect(Array.isArray(res.body.perCategory)).toBe(true);
  });

  it('maintenance-cost -> {perUnit, perCategory} arrays', async () => {
    const res = await admin.get(`/api/reports/maintenance-cost?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.perUnit)).toBe(true);
    expect(Array.isArray(res.body.perCategory)).toBe(true);
  });

  it('penalty-collection -> {detail, rollup} arrays', async () => {
    const res = await admin.get(`/api/reports/penalty-collection?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.detail)).toBe(true);
    expect(Array.isArray(res.body.rollup)).toBe(true);
  });

  it('revenue-by-day -> a plain array of {day, revenue} rows', async () => {
    const res = await admin.get(`/api/reports/revenue-by-day?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    for (const row of res.body) {
      expect(row.day).toBeTruthy();
      expect(Number(row.revenue)).toBeGreaterThan(0);
    }
  });
});

describe('known-seed presence (wide window, by id)', () => {
  it('penalty detail: seeded penalties 1 and 2 by id', async () => {
    const res = await admin.get(`/api/reports/penalty-collection?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);

    const p1 = res.body.detail.find((r) => r.penalty_id === 1);
    expect(p1).toBeTruthy();
    expect(p1.rental_id).toBe(4);
    expect(p1.days_overdue).toBe(3);
    expect(p1.daily_penalty_rate).toBe('150.00');
    expect(p1.penalty_amount).toBe('450.00');
    expect(p1.status).toBe('Resolved');
    expect(p1.resolution_method).toBe('Deposit Deduction');

    const p2 = res.body.detail.find((r) => r.penalty_id === 2);
    expect(p2).toBeTruthy();
    expect(p2.rental_id).toBe(7);
    expect(p2.days_overdue).toBe(4);
    expect(p2.status).toBe('Waived');
    expect(p2.resolution_method).toBeNull();
  });

  it('maintenance-cost per-unit: seeded log 1 actual cost appears under inventory_id 11', async () => {
    const res = await admin.get(`/api/reports/maintenance-cost?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);

    const unit11 = res.body.perUnit.find((r) => r.inventory_id === 11);
    expect(unit11).toBeTruthy();
    expect(unit11.log_count).toBeGreaterThanOrEqual(1);
    // Seed log 1 was quoted 800.00 and billed 950.00. The report tracks the
    // bill, so the floor is the actual figure — asserting >= 800 would pass
    // even if the query regressed to summing estimates.
    expect(Number(unit11.total_cost)).toBeGreaterThanOrEqual(950);
  });

  it('maintenance-cost excludes open work: an unfinished log\'s estimate is not spend', async () => {
    const res = await admin.get(`/api/reports/maintenance-cost?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);

    // Seed log 4 (unit 35) is In Progress with a 700.00 estimate and no bill.
    // A forecast is not money out the door, so the unit must report zero —
    // this is the assertion that pins the Completed-only rule, since summing
    // every log would put 700.00 here.
    const unit35 = res.body.perUnit.find((r) => r.inventory_id === 35);
    expect(unit35).toBeTruthy();
    expect(Number(unit35.total_cost)).toBe(0);
    expect(unit35.log_count).toBe(0);
  });

  it('equipment-utilization per-unit: zero-activity seeded unit 9 still appears (LEFT JOIN canary)', async () => {
    const res = await admin.get(`/api/reports/equipment-utilization?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);

    const unit9 = res.body.perUnit.find((r) => r.inventory_id === 9);
    expect(unit9).toBeTruthy();
    expect(Number(unit9.times_rented)).toBe(0);
    expect(Number(unit9.revenue)).toBe(0);
  });

  it('deposit-summary: seeded statuses present, rows keyed by status', async () => {
    const res = await admin.get(`/api/reports/deposit-summary?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);
    const statuses = res.body.map((r) => r.status);
    expect(statuses).toContain('Held');
    expect(statuses).toContain('Full Refund');
    expect(statuses).toContain('Partial Refund');
    expect(statuses).toContain('Forfeited');
    // deposit_count must be unique per status (GROUP BY d.status)
    expect(new Set(statuses).size).toBe(statuses.length);
  });
});

describe('fixture-scoped filter correctness (rental-history)', () => {
  const base = () => `/api/reports/rental-history?start=${FIXTURE_START}&end=${FIXTURE_END}`;

  it('unfiltered fixture-window call includes rental A', async () => {
    const res = await admin.get(base());
    expect(res.status).toBe(200);
    expect(res.body.some((r) => r.rental_id === rentalIds.A)).toBe(true);
  });

  it('customer=<rental A customer> includes it; customer=<rental B customer> excludes it', async () => {
    const included = await admin.get(`${base()}&customer=1`);
    expect(included.status).toBe(200);
    expect(included.body.some((r) => r.rental_id === rentalIds.A)).toBe(true);

    const excluded = await admin.get(`${base()}&customer=5`);
    expect(excluded.status).toBe(200);
    expect(excluded.body.some((r) => r.rental_id === rentalIds.A)).toBe(false);
  });

  it('category=<unitA category> includes it; category=<other> excludes it', async () => {
    const included = await admin.get(`${base()}&category=1`);
    expect(included.status).toBe(200);
    expect(included.body.some((r) => r.rental_id === rentalIds.A)).toBe(true);

    const excluded = await admin.get(`${base()}&category=2`);
    expect(excluded.status).toBe(200);
    expect(excluded.body.some((r) => r.rental_id === rentalIds.A)).toBe(false);
  });

  it('unit=<a rented unit> includes it; unit=<a unit not on the rental> excludes it', async () => {
    const included = await admin.get(`${base()}&unit=${UNIT_IDS.unitA}`);
    expect(included.status).toBe(200);
    expect(included.body.some((r) => r.rental_id === rentalIds.A)).toBe(true);

    const excluded = await admin.get(`${base()}&unit=${UNIT_IDS.unitOther}`);
    expect(excluded.status).toBe(200);
    expect(excluded.body.some((r) => r.rental_id === rentalIds.A)).toBe(false);
  });

  it('combined category + unit (both matching) includes it', async () => {
    const res = await admin.get(`${base()}&category=1&unit=${UNIT_IDS.unitA}`);
    expect(res.status).toBe(200);
    expect(res.body.some((r) => r.rental_id === rentalIds.A)).toBe(true);
  });
});

describe('inclusive end date boundary (rental A, rental_date = 2020-04-15)', () => {
  it('end = D includes it; end = D-1 excludes it', async () => {
    const onDay = await admin.get(`/api/reports/rental-history?start=${FIXTURE_START}&end=2020-04-15`);
    expect(onDay.status).toBe(200);
    expect(onDay.body.some((r) => r.rental_id === rentalIds.A)).toBe(true);

    const dayBefore = await admin.get(`/api/reports/rental-history?start=${FIXTURE_START}&end=2020-04-14`);
    expect(dayBefore.status).toBe(200);
    expect(dayBefore.body.some((r) => r.rental_id === rentalIds.A)).toBe(false);
  });
});

describe('revenue-by-day (rental A, rental_date = 2020-04-15)', () => {
  it('the fixture window includes rental A\'s day with a positive revenue figure', async () => {
    const res = await admin.get(`/api/reports/revenue-by-day?start=${FIXTURE_START}&end=${FIXTURE_END}`);
    expect(res.status).toBe(200);
    const day = res.body.find((r) => r.day === '2020-04-15');
    expect(day).toBeTruthy();
    expect(Number(day.revenue)).toBeGreaterThan(0);
  });

  it('end = D includes it; end = D-1 excludes it (inclusive end date boundary)', async () => {
    const onDay = await admin.get(`/api/reports/revenue-by-day?start=${FIXTURE_START}&end=2020-04-15`);
    expect(onDay.status).toBe(200);
    expect(onDay.body.some((r) => r.day === '2020-04-15')).toBe(true);

    const dayBefore = await admin.get(`/api/reports/revenue-by-day?start=${FIXTURE_START}&end=2020-04-14`);
    expect(dayBefore.status).toBe(200);
    expect(dayBefore.body.some((r) => r.day === '2020-04-15')).toBe(false);
  });

  it('a range that excludes rental A entirely comes back with no matching day', async () => {
    // Rental B is dated 2020-04-05 — a range starting the day after it and
    // ending the day before rental A's date captures neither fixture.
    const res = await admin.get(`/api/reports/revenue-by-day?start=2020-04-06&end=2020-04-14`);
    expect(res.status).toBe(200);
    expect(res.body.some((r) => r.day === '2020-04-15')).toBe(false);
    expect(res.body.some((r) => r.day === '2020-04-05')).toBe(false);
  });
});

describe('markOverdue effect (rental B, past expected_return_date)', () => {
  it('reads back status = Overdue in rental-history after the endpoint call', async () => {
    const res = await admin.get(`/api/reports/rental-history?start=${FIXTURE_START}&end=${FIXTURE_END}`);
    expect(res.status).toBe(200);
    const rowB = res.body.find((r) => r.rental_id === rentalIds.B);
    expect(rowB).toBeTruthy();
    expect(rowB.status).toBe('Overdue');
  });
});
