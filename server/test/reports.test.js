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
      `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, acquired_date)
       VALUES (?, ?, 'Reports Test Unit', 'Test Brand', 100.00, '2026-01-01')`,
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
  '/api/reports/equipment-performance',
  '/api/reports/recovery',
  '/api/reports/revenue',
];

describe('RBAC', () => {
  it('unauthenticated -> 401 on all four', async () => {
    const results = await Promise.all(
      ENDPOINTS.map((path) => request(app).get(`${path}?start=${SEED_START}&end=${SEED_END}`))
    );
    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });

  it('Staff session -> 403 on all four', async () => {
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

  it('junk customer/category/unit/deposit -> 400 each', async () => {
    const base = `/api/reports/rental-history?start=${SEED_START}&end=${SEED_END}`;
    const results = await Promise.all([
      admin.get(`${base}&customer=abc`),
      admin.get(`${base}&category=abc`),
      admin.get(`${base}&unit=abc`),
      admin.get(`${base}&customer=-1`),
      // deposit is an ENUM, not an id — anything outside the enum is a 400,
      // never a silent no-op filter.
      admin.get(`${base}&deposit=NotAStatus`),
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

  it('missing start -> 400 on the other three endpoints too', async () => {
    const others = ENDPOINTS.filter((p) => p !== '/api/reports/rental-history');
    const results = await Promise.all(others.map((path) => admin.get(`${path}?end=${SEED_END}`)));
    for (const res of results) {
      expect(res.status).toBe(400);
    }
  });

  it('absent granularity is accepted and means day (the dashboard deep-link sends none)', async () => {
    const res = await admin.get(`/api/reports/revenue?start=${FIXTURE_START}&end=${FIXTURE_END}`);
    expect(res.status).toBe(200);
    // Rental A is dated 2020-04-15; at day granularity its bucket is that
    // exact date, which no coarser granularity would produce.
    expect(res.body.some((r) => r.period === '2020-04-15')).toBe(true);
  });

  it('unknown granularity -> 400, and never reaches the query', async () => {
    // The granularity picks a SQL fragment (a `?` cannot bind an expression),
    // so an unvalidated value would be query-fragment injection. A 500 here
    // would mean it got past the whitelist and blew up in MySQL instead; a
    // 200 would mean it silently ran as some default.
    const results = await Promise.all([
      admin.get(`/api/reports/revenue?start=${SEED_START}&end=${SEED_END}&granularity=hour`),
      admin.get(`/api/reports/revenue?start=${SEED_START}&end=${SEED_END}&granularity=DATE(r.rental_date)`),
      admin.get(`/api/reports/revenue?start=${SEED_START}&end=${SEED_END}&granularity=1)),1--`),
    ]);
    for (const res of results) {
      expect(res.status).toBe(400);
    }
  });
});

describe('shape', () => {
  it('equipment-performance -> {perUnit, perCategory} arrays carrying both measures', async () => {
    const res = await admin.get(`/api/reports/equipment-performance?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.perUnit)).toBe(true);
    expect(Array.isArray(res.body.perCategory)).toBe(true);
    for (const row of [res.body.perUnit[0], res.body.perCategory[0]]) {
      expect(row).toHaveProperty('times_rented');
      expect(row).toHaveProperty('revenue');
      expect(row).toHaveProperty('log_count');
      expect(row).toHaveProperty('total_cost');
      expect(row).toHaveProperty('net');
    }
  });

  it('recovery -> {deposits, penalties} arrays', async () => {
    const res = await admin.get(`/api/reports/recovery?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.deposits)).toBe(true);
    expect(Array.isArray(res.body.penalties)).toBe(true);
  });

  it('revenue -> a plain array of {period, revenue} rows', async () => {
    const res = await admin.get(`/api/reports/revenue?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    for (const row of res.body) {
      expect(row.period).toBeTruthy();
      expect(Number(row.revenue)).toBeGreaterThan(0);
    }
  });
});

describe('equipment-performance merge (the two halves must be joined by id, not zipped)', () => {
  const url = () => `/api/reports/equipment-performance?start=${SEED_START}&end=${SEED_END}`;

  it('a unit with maintenance carries its OWN cost, not another row\'s', async () => {
    // The two source queries sort differently — utilization by times_rented
    // DESC, maintenance by total_cost DESC — so a positional zip would pair
    // unit 11's revenue with some other unit's repair bill and produce a
    // table that looks entirely plausible while being wrong on every row.
    // Seed log 1 bills 950.00 against inventory_id 11.
    const res = await admin.get(url());
    expect(res.status).toBe(200);
    const unit11 = res.body.perUnit.find((r) => r.inventory_id === 11);
    expect(unit11).toBeTruthy();
    expect(Number(unit11.total_cost)).toBeGreaterThanOrEqual(950);
    expect(unit11.log_count).toBeGreaterThanOrEqual(1);
  });

  it('a unit with revenue but no maintenance reports 0, not null or missing', async () => {
    // Seeded unit 9 has no rentals AND no maintenance in range — the
    // LEFT JOIN canary on both halves at once.
    const res = await admin.get(url());
    expect(res.status).toBe(200);
    const unit9 = res.body.perUnit.find((r) => r.inventory_id === 9);
    expect(unit9).toBeTruthy();
    expect(Number(unit9.times_rented)).toBe(0);
    expect(Number(unit9.revenue)).toBe(0);
    expect(unit9.log_count).toBe(0);
    expect(Number(unit9.total_cost)).toBe(0);
    expect(Number(unit9.net)).toBe(0);
  });

  it('open work is still excluded after the merge (estimates are not spend)', async () => {
    // Seed log 4 (unit 35) is In Progress with a 700.00 estimate and no bill.
    const res = await admin.get(url());
    expect(res.status).toBe(200);
    const unit35 = res.body.perUnit.find((r) => r.inventory_id === 35);
    expect(unit35).toBeTruthy();
    expect(Number(unit35.total_cost)).toBe(0);
    expect(unit35.log_count).toBe(0);
  });

  it('net equals revenue minus upkeep on every row', async () => {
    const res = await admin.get(url());
    expect(res.status).toBe(200);
    expect(res.body.perUnit.length).toBeGreaterThan(0);
    for (const row of res.body.perUnit) {
      expect(Number(row.net)).toBeCloseTo(Number(row.revenue) - Number(row.total_cost), 2);
    }
  });

  it('every unit appears exactly once — the merge must not duplicate rows', async () => {
    const res = await admin.get(url());
    expect(res.status).toBe(200);
    const ids = res.body.perUnit.map((r) => r.inventory_id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('known-seed presence (wide window, by id)', () => {
  it('penalty detail: seeded penalties 1 and 2 by id', async () => {
    const res = await admin.get(`/api/reports/recovery?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);

    const p1 = res.body.penalties.find((r) => r.penalty_id === 1);
    expect(p1).toBeTruthy();
    expect(p1.rental_id).toBe(4);
    expect(p1.days_overdue).toBe(3);
    expect(p1.daily_penalty_rate).toBe('150.00');
    expect(p1.penalty_amount).toBe('450.00');
    expect(p1.status).toBe('Resolved');
    expect(p1.resolution_method).toBe('Deposit Deduction');

    const p2 = res.body.penalties.find((r) => r.penalty_id === 2);
    expect(p2).toBeTruthy();
    expect(p2.rental_id).toBe(7);
    expect(p2.days_overdue).toBe(4);
    expect(p2.status).toBe('Waived');
    // A NULL resolution_method must survive the response intact: the client
    // now derives the by-status-and-method rollup from these rows, and this
    // is the one that has to become its own group rather than being dropped.
    expect(p2.resolution_method).toBeNull();
  });

  it('deposit rollup: seeded statuses present, rows keyed by status', async () => {
    const res = await admin.get(`/api/reports/recovery?start=${SEED_START}&end=${SEED_END}`);
    expect(res.status).toBe(200);
    const statuses = res.body.deposits.map((r) => r.status);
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

  it('deposit=<A\'s status> includes it; deposit=<a different status> excludes it', async () => {
    // Both fixture rentals took a Cash deposit at checkout, which defaults to
    // 'Held' — so Held includes A, and any concrete other status excludes it.
    const included = await admin.get(`${base()}&deposit=Held`);
    expect(included.status).toBe(200);
    expect(included.body.some((r) => r.rental_id === rentalIds.A)).toBe(true);

    const excluded = await admin.get(`${base()}&deposit=Forfeited`);
    expect(excluded.status).toBe(200);
    expect(excluded.body.some((r) => r.rental_id === rentalIds.A)).toBe(false);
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

describe('revenue (rental A = 2020-04-15 Wed, rental B = 2020-04-05 Sun)', () => {
  const range = (extra = '') => `/api/reports/revenue?start=${FIXTURE_START}&end=${FIXTURE_END}${extra}`;

  it('the fixture window includes rental A\'s day with a positive revenue figure', async () => {
    const res = await admin.get(range());
    expect(res.status).toBe(200);
    const day = res.body.find((r) => r.period === '2020-04-15');
    expect(day).toBeTruthy();
    expect(Number(day.revenue)).toBeGreaterThan(0);
  });

  it('end = D includes it; end = D-1 excludes it (inclusive end date boundary)', async () => {
    const onDay = await admin.get(`/api/reports/revenue?start=${FIXTURE_START}&end=2020-04-15`);
    expect(onDay.status).toBe(200);
    expect(onDay.body.some((r) => r.period === '2020-04-15')).toBe(true);

    const dayBefore = await admin.get(`/api/reports/revenue?start=${FIXTURE_START}&end=2020-04-14`);
    expect(dayBefore.status).toBe(200);
    expect(dayBefore.body.some((r) => r.period === '2020-04-15')).toBe(false);
  });

  it('a range that excludes rental A entirely comes back with no matching day', async () => {
    // Rental B is dated 2020-04-05 — a range starting the day after it and
    // ending the day before rental A's date captures neither fixture.
    const res = await admin.get(`/api/reports/revenue?start=2020-04-06&end=2020-04-14`);
    expect(res.status).toBe(200);
    expect(res.body.some((r) => r.period === '2020-04-15')).toBe(false);
    expect(res.body.some((r) => r.period === '2020-04-05')).toBe(false);
  });

  it('week buckets start on MONDAY: a Sunday rental belongs to the week before it', async () => {
    // This is the off-by-one probe. Rental B falls on Sunday 2020-04-05.
    // Under ISO/Monday weeks its bucket is Monday 2020-03-30 — a date
    // OUTSIDE the requested range, which is correct and is exactly why the
    // client must snap its zero-fill cursor back to the period start.
    // A Sunday-start implementation would instead stamp it 2020-04-05, and
    // a naive one would stamp it 2020-04-06 (the following Monday).
    const res = await admin.get(range('&granularity=week'));
    expect(res.status).toBe(200);
    expect(res.body.some((r) => r.period === '2020-03-30')).toBe(true);
    expect(res.body.some((r) => r.period === '2020-04-05')).toBe(false);

    // Rental A falls on Wednesday 2020-04-15 -> Monday 2020-04-13.
    expect(res.body.some((r) => r.period === '2020-04-13')).toBe(true);
  });

  it('month and year buckets stamp the first of the period', async () => {
    const [month, year] = await Promise.all([
      admin.get(range('&granularity=month')),
      admin.get(range('&granularity=year')),
    ]);
    expect(month.status).toBe(200);
    expect(month.body.some((r) => r.period === '2020-04-01')).toBe(true);

    expect(year.status).toBe(200);
    expect(year.body.some((r) => r.period === '2020-01-01')).toBe(true);
  });

  it('a coarser bucket totals its finer buckets exactly', async () => {
    // Both fixture rentals sit inside April 2020, so the month bucket must
    // equal the sum of every day bucket in the window — the assertion that
    // catches a bucket expression that silently drops or double-counts rows.
    const [byDay, byMonth] = await Promise.all([admin.get(range()), admin.get(range('&granularity=month'))]);
    expect(byDay.status).toBe(200);
    expect(byMonth.status).toBe(200);

    const dayTotal = byDay.body.reduce((sum, r) => sum + Number(r.revenue), 0);
    const monthTotal = byMonth.body.reduce((sum, r) => sum + Number(r.revenue), 0);
    expect(monthTotal).toBeCloseTo(dayTotal, 2);
  });

  it('every granularity stamps a plain YYYY-MM-DD, never a label', async () => {
    // The client keys its zero-fill map on these strings and formats them as
    // dates; a label like "2020-04" or "Apr 2020" would match nothing and
    // silently blank the chart.
    const results = await Promise.all(
      ['day', 'week', 'month', 'year'].map((g) => admin.get(range(`&granularity=${g}`)))
    );
    for (const res of results) {
      expect(res.status).toBe(200);
      expect(res.body.length).toBeGreaterThan(0);
      for (const row of res.body) {
        expect(row.period).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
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
