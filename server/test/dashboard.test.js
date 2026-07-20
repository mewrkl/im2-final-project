import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import * as dashboardDb from '../src/db/dashboard.js';
import sessionStore from '../src/shared/sessionStore.js';

let agent;

const UNIT_IDS = {};
const rentalIds = {};

// Formats today + `offsetDays` on the LOCAL calendar, never UTC — this must
// agree with the DB server's local clock the same way rentals.test.js's
// isoDate does, since the recent/attention/revenue queries all compare
// against CURDATE().
function isoDate(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

beforeAll(async () => {
  agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  expect(res.status).toBe(200);

  // Dedicated Available units, not touched by any other suite's checkout flow.
  const specs = ['dueToday', 'overdue', 'awaiting', 'balance', 'healthyActive', 'penaltyPending'];
  for (const name of specs) {
    const [result] = await pool.query(
      `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, replacement_cost, acquired_date)
       VALUES (1, ?, 'Dashboard Test Unit', 'Test Brand', 100.00, 5000.00, '2026-01-01')`,
      [`DASHBOARD-TEST-${name}-${Date.now()}`]
    );
    UNIT_IDS[name] = result.insertId;
  }

  // Fixture 1: due today — Active, expected_return_date = today. Same-day
  // checkout/return window charges a minimum 1 day (rentals.js's insertItem
  // GREATEST(...,1)), so this rental's line_subtotal is exactly one day's rate.
  // Recent rentals: status "Due today".
  const dueTodayRes = await agent.post('/api/rentals').send({
    customer_id: 1,
    items: [{ inventory_id: UNIT_IDS.dueToday }],
    expected_return_date: isoDate(0),
    deposit_method: 'Cash',
  });
  expect(dueTodayRes.status).toBe(201);
  rentalIds.dueToday = dueTodayRes.body.rental_id;

  // Fixture 2: overdue — checked out normally, then backdated. Both
  // rental_date and expected_return_date must move together or
  // chk_rentals_expected fires (expected_return_date >= DATE(rental_date)).
  // Needs attention: 'Overdue', days_overdue >= 1.
  const overdueRes = await agent.post('/api/rentals').send({
    customer_id: 1,
    items: [{ inventory_id: UNIT_IDS.overdue }],
    expected_return_date: isoDate(3),
    deposit_method: 'Cash',
  });
  expect(overdueRes.status).toBe(201);
  rentalIds.overdue = overdueRes.body.rental_id;
  await pool.query(
    `UPDATE Rentals SET rental_date = '2020-04-01 09:00:00', expected_return_date = '2020-04-03' WHERE rental_id = ?`,
    [rentalIds.overdue]
  );

  // Fixture 3: awaiting settlement — checked out, returned in Good condition,
  // deposit deliberately left alone afterwards. No special setup is needed to
  // reach this state: returnRental never touches the Deposits row, so every
  // return lands here, and resolving is a separate call this fixture simply
  // never makes. Needs attention: status "Unsettled" (a still-Held deposit is
  // now an attention row, penalty-pending or not).
  const awaitingRes = await agent.post('/api/rentals').send({
    customer_id: 1,
    items: [{ inventory_id: UNIT_IDS.awaiting }],
    expected_return_date: isoDate(3),
    deposit_method: 'Cash',
  });
  expect(awaitingRes.status).toBe(201);
  rentalIds.awaiting = awaitingRes.body.rental_id;

  const [awaitingLines] = await pool.query(
    'SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?',
    [rentalIds.awaiting]
  );
  const awaitingReturn = await agent.post(`/api/rentals/${rentalIds.awaiting}/return`).send({
    items: [{ rental_item_id: awaitingLines[0].rental_item_id, return_condition: 'Good' }],
  });
  expect(awaitingReturn.status).toBe(200);
  expect(awaitingReturn.body.status).toBe('Returned');

  // Fixture 4: balance owed — returned like fixture 3, then the deposit is
  // pushed straight to its post-settlement shortfall state by direct UPDATE
  // (the same shortcut the overdue fixture takes with backdating): Forfeited
  // with an Outstanding uncovered pair, satisfying chk_deposit_uncovered_pair.
  // Needs attention: 'Balance owed', amount = the uncovered balance (123.45).
  const balanceRes = await agent.post('/api/rentals').send({
    customer_id: 1,
    items: [{ inventory_id: UNIT_IDS.balance }],
    expected_return_date: isoDate(3),
    deposit_method: 'Cash',
  });
  expect(balanceRes.status).toBe(201);
  rentalIds.balance = balanceRes.body.rental_id;
  const [balanceLines] = await pool.query(
    'SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?',
    [rentalIds.balance]
  );
  const balanceReturn = await agent.post(`/api/rentals/${rentalIds.balance}/return`).send({
    items: [{ rental_item_id: balanceLines[0].rental_item_id, return_condition: 'Good' }],
  });
  expect(balanceReturn.status).toBe(200);
  await pool.query(
    `UPDATE Deposits
        SET status = 'Forfeited', refund_amount = 0.00, resolved_at = NOW(),
            uncovered_amount = 123.45, uncovered_status = 'Outstanding'
      WHERE rental_id = ?`,
    [rentalIds.balance]
  );

  // Fixture 5: healthy Active — due back well in the future. This is the
  // crowding-regression canary: it must appear in `recent.rows` with status
  // "Active", never in `attention.rows`, even while the overdue fixture above
  // exists alongside it (recent and attention are separate queries with
  // separate LIMITs, plus recent's own WHERE excludes every attention class,
  // specifically to prevent a pile in one from pushing a row out of the
  // other or double-listing the same rental).
  const healthyRes = await agent.post('/api/rentals').send({
    customer_id: 1,
    items: [{ inventory_id: UNIT_IDS.healthyActive }],
    expected_return_date: isoDate(14),
    deposit_method: 'Cash',
  });
  expect(healthyRes.status).toBe(201);
  rentalIds.healthyActive = healthyRes.body.rental_id;

  // Fixture 6: penalty pending — checked out, backdated into the past like
  // the overdue fixture, then returned today. DATEDIFF(actual, expected) >= 1
  // makes rentals.js's insertLatePenalty fire automatically inside the return
  // transaction, landing a fresh 'Pending' Late_Penalties row — the server
  // never lets a return decide its own penalty, so this fixture reaches
  // 'Penalty pending' the same way production traffic would, with no direct
  // Late_Penalties UPDATE. Needs attention: 'Unsettled' (its Held deposit puts
  // it in the broadened arm; penalty-pending is a subset of unsettled).
  const penaltyPendingRes = await agent.post('/api/rentals').send({
    customer_id: 1,
    items: [{ inventory_id: UNIT_IDS.penaltyPending }],
    expected_return_date: isoDate(3),
    deposit_method: 'Cash',
  });
  expect(penaltyPendingRes.status).toBe(201);
  rentalIds.penaltyPending = penaltyPendingRes.body.rental_id;
  await pool.query(
    `UPDATE Rentals SET rental_date = '2020-05-01 09:00:00', expected_return_date = '2020-05-03' WHERE rental_id = ?`,
    [rentalIds.penaltyPending]
  );
  const [penaltyLines] = await pool.query(
    'SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?',
    [rentalIds.penaltyPending]
  );
  const penaltyReturn = await agent.post(`/api/rentals/${rentalIds.penaltyPending}/return`).send({
    items: [{ rental_item_id: penaltyLines[0].rental_item_id, return_condition: 'Good' }],
  });
  expect(penaltyReturn.status).toBe(200);
  const [penaltyRows] = await pool.query(
    `SELECT status FROM Late_Penalties WHERE rental_id = ?`,
    [rentalIds.penaltyPending]
  );
  expect(penaltyRows[0]).toBeTruthy();
  expect(penaltyRows[0].status).toBe('Pending');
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

describe('GET /api/dashboard', () => {
  it('401 unauthenticated', async () => {
    const res = await request(app).get('/api/dashboard');
    expect(res.status).toBe(401);
  });

  it('response shape: stats unchanged, recent/attention payload present with the right nesting', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    const { stats } = res.body;
    expect(typeof stats.active_rentals).toBe('number');
    expect(stats.active_rentals).toBeGreaterThanOrEqual(0);
    expect(typeof stats.overdue_rentals).toBe('number');
    expect(stats.overdue_rentals).toBeGreaterThanOrEqual(0);
    expect(typeof stats.available_units).toBe('number');
    expect(stats.available_units).toBeGreaterThanOrEqual(0);
    expect(typeof stats.held_deposit_total).toBe('string');
    expect(stats.held_deposit_total).toMatch(/^\d+\.\d{2}$/);
    expect(typeof stats.outstanding_balances).toBe('number');
    expect(stats.outstanding_balances).toBeGreaterThanOrEqual(0);

    expect(Array.isArray(res.body.recent.rows)).toBe(true);
    expect(res.body.recent.total).toBeUndefined(); // recent is a recency feed — no total
    expect(Array.isArray(res.body.attention.rows)).toBe(true);
    expect(typeof res.body.attention.total).toBe('number');
    expect(Array.isArray(res.body.fleet.by_availability)).toBe(true);
    expect(res.body.fleet.by_category).toBeUndefined();
    expect(Array.isArray(res.body.revenue_3m)).toBe(true);
  });

  it('attention.by_class carries all three arms and they sum to the total', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    const { by_class: byClass, total } = res.body.attention;
    expect(typeof byClass.overdue).toBe('number');
    expect(typeof byClass.unsettled).toBe('number');
    expect(typeof byClass.balance_owed).toBe('number');
    // The arms are mutually exclusive, so this is a plain sum — a regression
    // that let them overlap would break it.
    expect(byClass.overdue + byClass.unsettled + byClass.balance_owed).toBe(total);
  });

  // THE drift regression. The card renders each by_class count as a link into
  // the matching Rentals filter, so if the dashboard and rentals predicates
  // ever diverge, a user clicks "2 balance owed" and lands on a list of 1.
  // Both sides read through one shared fragment (db/rentalPredicates.js);
  // this proves it end-to-end through the two real endpoints.
  it('every attention count equals the number of rows its Rentals filter returns', async () => {
    const dash = await agent.get('/api/dashboard');
    expect(dash.status).toBe(200);
    const byClass = dash.body.attention.by_class;

    const cases = [
      ['overdue', '/api/rentals?status=Overdue&pageSize=100'],
      ['unsettled', '/api/rentals?settlement=unsettled&pageSize=100'],
      ['balance_owed', '/api/rentals?settlement=balance_owed&pageSize=100'],
    ];

    for (const [key, url] of cases) {
      const list = await agent.get(url);
      expect(list.status).toBe(200);
      // `total`, not rows.length — the count is of the whole slice, and a
      // parallel suite could push it past one page.
      expect({ [key]: list.body.total }).toEqual({ [key]: byClass[key] });
    }
  });

  // Content-correctness checks go straight at the db function with a big
  // limit, not through the endpoint's PREVIEW_LIMIT=5 preview: vitest runs
  // every test file in parallel against one shared DB (the parallel-tests
  // rule — no global assertions), and other suites' own Active/Overdue
  // fixtures can easily fill a 5-row preview and crowd a specific fixture out
  // without that being a real defect. Only the true-count/shape/ordering
  // assertions below exercise the live endpoint, since those hold regardless
  // of how many other rows exist.
  it('recent includes the due-today fixture with status "Due today" and both of its dates', async () => {
    const rows = await dashboardDb.listRecentRentals(pool, { limit: 1000 });
    const row = rows.find((r) => r.rental_id === rentalIds.dueToday);
    expect(row).toBeTruthy();
    expect(row.status).toBe('Due today');
    expect(row.rental_date).toBe(isoDate(0));
    // The due date replaced the money column on this table — the client can't
    // render a "Due" column the query doesn't project.
    expect(row.expected_return_date).toBe(isoDate(0));
  });

  it('attention includes the backdated overdue fixture with days_overdue >= 1', async () => {
    const rows = await dashboardDb.listAttention(pool, { limit: 1000 });
    const row = rows.find((r) => r.rental_id === rentalIds.overdue);
    expect(row).toBeTruthy();
    expect(row.status).toBe('Overdue');
    expect(row.days_overdue).toBeGreaterThanOrEqual(1);
  });

  it('recent excludes the Overdue fixture — Overdue rentals live only in Needs attention', async () => {
    const rows = await dashboardDb.listRecentRentals(pool, { limit: 1000 });
    expect(rows.find((r) => r.rental_id === rentalIds.overdue)).toBeFalsy();
  });

  it('attention.total is a true count, at least the one fixture that must be in it', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // A floor, never an exact count — other suites can have their own
    // Overdue/Penalty-pending/Balance-owed rentals in flight concurrently.
    expect(res.body.attention.total).toBeGreaterThanOrEqual(1);
  });

  it('every Overdue row in the attention list sorts worst (most days overdue) first, rental_id ASC as the tiebreak', async () => {
    const rows = (await dashboardDb.listAttention(pool, { limit: 1000 })).filter((r) => r.status === 'Overdue');
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1];
      const cur = rows[i];
      expect(
        prev.days_overdue > cur.days_overdue ||
          (prev.days_overdue === cur.days_overdue && prev.rental_id <= cur.rental_id)
      ).toBe(true);
    }
  });

  // Crowding regression: recent/attention are separate queries with separate
  // LIMITs, and recent's own WHERE excludes every attention class, so a pile
  // in one table can never push a row out of the other nor double-list a
  // rental. This fixture set deliberately has an Overdue rental present
  // alongside the healthy-active one.
  it('the healthy-active fixture appears in recent.rows as status "Active", never in attention at any limit', async () => {
    const attentionRows = await dashboardDb.listAttention(pool, { limit: 1000 });
    expect(attentionRows.find((r) => r.rental_id === rentalIds.healthyActive)).toBeFalsy();

    const recentRows = await dashboardDb.listRecentRentals(pool, { limit: 1000 });
    const row = recentRows.find((r) => r.rental_id === rentalIds.healthyActive);
    expect(row).toBeTruthy();
    expect(row.status).toBe('Active');

    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.attention.rows.find((r) => r.rental_id === rentalIds.healthyActive)).toBeFalsy();
  });

  it('fleet.by_availability only ever uses the four real availability values, each with a non-negative count', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    const seen = res.body.fleet.by_availability.map((r) => r.availability);
    for (const availability of seen) {
      expect(['Available', 'Rented Out', 'Under Maintenance', 'Retired']).toContain(availability);
    }
    for (const row of res.body.fleet.by_availability) {
      expect(row.count).toBeGreaterThanOrEqual(0);
    }
  });

  it('fleet.by_availability counts at least the fixture units still checked out as Rented Out', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // dueToday, overdue and healthyActive were checked out and never
    // returned in this suite; the awaiting/balance/penaltyPending units came
    // back Good, so they're Available again — only the three still-out units
    // contribute a guaranteed floor to Rented Out.
    const rentedOut = res.body.fleet.by_availability.find((r) => r.availability === 'Rented Out');
    expect(rentedOut).toBeTruthy();
    expect(rentedOut.count).toBeGreaterThanOrEqual(3);
  });

  it('revenue_3m buckets by month and carries at least this fixture\'s own charge in the current one', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    const currentMonth = isoDate(0).slice(0, 7); // 'YYYY-MM'
    const row = res.body.revenue_3m.find((r) => r.month === currentMonth);
    expect(row).toBeTruthy();
    // A floor, never an exact figure — other suites can also book revenue in
    // this month concurrently. The dueToday fixture alone guarantees at least
    // one day's rate (100.00) landed inside it.
    expect(Number(row.revenue)).toBeGreaterThanOrEqual(100);
  });

  it('revenue_3m returns YYYY-MM keys only, and never more than 3 of them', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // Same bucket-key shape as customers.js's newPerMonth, so the client's
    // fill can match on it.
    for (const row of res.body.revenue_3m) {
      expect(row.month).toMatch(/^\d{4}-\d{2}$/);
    }
    // Window is the current month plus the two before it — a wider window
    // would silently un-do the whole point of the monthly re-bucketing.
    expect(res.body.revenue_3m.length).toBeLessThanOrEqual(3);
  });

  it('attention reads a returned-but-Held fixture as "Unsettled", and it is excluded from recent', async () => {
    // The awaiting fixture is Returned with its deposit still Held and no
    // pending penalty. Broadening the middle arm to every still-Held deposit
    // (UNSETTLED_CONDITION) means it is now an attention row, not a recent one.
    // Direct db call, big limit — same crowding rationale as the other content
    // checks above.
    const attentionRows = await dashboardDb.listAttention(pool, { limit: 1000 });
    const row = attentionRows.find((r) => r.rental_id === rentalIds.awaiting);
    expect(row).toBeTruthy();
    expect(row.status).toBe('Unsettled');

    // The exclusion is the point: an Unsettled rental must never also show up
    // in Recent rentals.
    const recentRows = await dashboardDb.listRecentRentals(pool, { limit: 1000 });
    expect(recentRows.find((r) => r.rental_id === rentalIds.awaiting)).toBeFalsy();
  });

  it('attention reads the penalty-pending fixture as "Unsettled" (penalty-pending is a subset), and excludes it from recent', async () => {
    // A Held deposit behind a Pending penalty is still an unsettled deposit, so
    // it lands in the same broadened middle arm labelled "Unsettled".
    const attentionRows = await dashboardDb.listAttention(pool, { limit: 1000 });
    const row = attentionRows.find((r) => r.rental_id === rentalIds.penaltyPending);
    expect(row).toBeTruthy();
    expect(row.status).toBe('Unsettled');

    // Still never in Recent rentals.
    const recentRows = await dashboardDb.listRecentRentals(pool, { limit: 1000 });
    expect(recentRows.find((r) => r.rental_id === rentalIds.penaltyPending)).toBeFalsy();
  });

  it('a Balance-owed row carries its rental\'s real uncovered amount', async () => {
    // Straight at the db function with a big limit — the endpoint's LIMIT
    // preview could crowd this fixture out on a shared/seeded DB, and what's
    // under test is the union's column carry-through, not the preview bound.
    const rows = await dashboardDb.listAttention(pool, { limit: 1000 });
    const row = rows.find((r) => r.rental_id === rentalIds.balance && r.status === 'Balance owed');
    expect(row).toBeTruthy();
    expect(row.amount).toBe('123.45');

    // The exclusion is the point: a Balance-owed rental must never also
    // show up in Recent rentals.
    const recentRows = await dashboardDb.listRecentRentals(pool, { limit: 1000 });
    expect(recentRows.find((r) => r.rental_id === rentalIds.balance)).toBeFalsy();
  });

  it('every recent row is Due today, Active, Unsettled, Completed, or Cancelled', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // Closed rentals show the same derived settlement words the Rentals and
    // Deposits pages badge — 'Unsettled' / 'Completed' — never the stored
    // 'Returned' nor the old bespoke 'Awaiting settlement'.
    for (const row of res.body.recent.rows) {
      expect(['Due today', 'Active', 'Unsettled', 'Completed', 'Cancelled']).toContain(row.status);
      expect(row.customer_name).toBeTruthy();
    }
  });

  it('a fully-settled Returned rental reads as "Completed", and no recent row still says "Returned"', async () => {
    // The rename is the point: the STORED status stays 'Returned' (physical
    // fact), the DERIVED display word is 'Completed'. Several seed rentals were
    // returned clean with a resolved deposit, so a Completed row is always
    // present at limit 1000 (past any preview crowding).
    const rows = await dashboardDb.listRecentRentals(pool, { limit: 1000 });
    expect(rows.some((r) => r.status === 'Completed')).toBe(true);
    expect(rows.every((r) => r.status !== 'Returned')).toBe(true);
  });

  it('every attention row is Overdue, Unsettled, or Balance owed, sorted worst class first', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    const statuses = res.body.attention.rows.map((r) => r.status);
    for (const status of statuses) {
      expect(['Overdue', 'Unsettled', 'Balance owed']).toContain(status);
    }
    // Once an Unsettled row is seen, no later row may be Overdue; once a
    // Balance-owed row is seen, no later row may be Overdue or Unsettled
    // (checks the "never returns to an earlier class" direction).
    const firstUnsettled = statuses.indexOf('Unsettled');
    const lateOverdue = firstUnsettled === -1 ? -1 : statuses.slice(firstUnsettled).indexOf('Overdue');
    expect(lateOverdue).toBe(-1);

    const firstBalance = statuses.indexOf('Balance owed');
    const lateEarlier =
      firstBalance === -1
        ? -1
        : statuses.slice(firstBalance).findIndex((s) => s === 'Overdue' || s === 'Unsettled');
    expect(lateEarlier).toBe(-1);
  });

  it('held_deposit_total is at least the own fixtures\' deposit total', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // All fixture units have deposit_amount 500.00; dueToday, overdue,
    // awaiting, healthyActive and penaltyPending all leave their deposit
    // Held (balance's was deliberately forfeited by direct UPDATE), so
    // together they hold at least 2500.00 — a floor, never an exact total
    // (parallel suites hold their own deposits concurrently).
    expect(Number(res.body.stats.held_deposit_total)).toBeGreaterThanOrEqual(2500);
  });

  // Ordering regression: recent is a plain rental_date DESC feed. Two
  // fixtures created seconds apart during this suite's own beforeAll share
  // today's CURDATE(), so rental_date alone can't distinguish them — assert
  // the rental_id DESC tiebreak instead, which is deterministic regardless
  // of clock resolution.
  it('recent sorts by rental_date DESC, rental_id DESC as the tiebreak, among same-day fixtures', async () => {
    const rows = await dashboardDb.listRecentRentals(pool, { limit: 1000 });
    // Only the two still-Active same-day fixtures remain in recent — the
    // awaiting fixture is now an Unsettled attention row (a still-Held deposit),
    // so it's excluded here.
    const sameDayIds = [rentalIds.dueToday, rentalIds.healthyActive]
      .map((id) => rows.findIndex((r) => r.rental_id === id))
      .filter((idx) => idx !== -1);
    // Every one of this suite's own same-day recent fixtures must be
    // present, and their positions must agree with rental_id DESC (later
    // insert = higher rental_id = created later = sorts earlier).
    expect(sameDayIds.length).toBe(2);
    const idsInOrder = sameDayIds.map((idx) => rows[idx].rental_id);
    const sortedDesc = [...idsInOrder].sort((a, b) => b - a);
    // Not a strict full-list assertion (other rows from other suites can
    // interleave) — just that this suite's own three fixtures, wherever they
    // land, appear in rental_id-descending relative order among themselves.
    const positionById = new Map(rows.map((r, i) => [r.rental_id, i]));
    const orderedByPosition = [...idsInOrder].sort((a, b) => positionById.get(a) - positionById.get(b));
    expect(orderedByPosition).toEqual(sortedDesc);
  });
});
