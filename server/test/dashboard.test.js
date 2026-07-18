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
// isoDate does, since the action_returns/active/revenue queries all compare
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
      `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, deposit_amount, acquired_date)
       VALUES (1, ?, 'Dashboard Test Unit', 'Test Brand', 100.00, 500.00, '2026-01-01')`,
      [`DASHBOARD-TEST-${name}-${Date.now()}`]
    );
    UNIT_IDS[name] = result.insertId;
  }

  // Fixture 1: due today — Active, expected_return_date = today. Same-day
  // checkout/return window charges a minimum 1 day (rentals.js's insertItem
  // GREATEST(...,1)), so this rental's line_subtotal is exactly one day's rate.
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
  // never makes.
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
  // This rental HAS a real return date — the settlement queue must carry it
  // through the Balance-owed half of its union, not blank it out.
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
  // crowding-regression canary: it must appear in `active.rows`, never in
  // `action_returns.rows`, even while the overdue fixture above exists
  // alongside it (the bug the sectioned reshape exists to prevent was a
  // single shared LIMIT letting Overdue rows push rows like this one off the
  // end of a merged feed).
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
  // Late_Penalties UPDATE.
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

  it('response shape: stats unchanged, sectioned payload present with the right nesting', async () => {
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

    expect(Array.isArray(res.body.action_returns.rows)).toBe(true);
    expect(typeof res.body.action_returns.total).toBe('number');
    expect(Array.isArray(res.body.action_settlements.rows)).toBe(true);
    expect(typeof res.body.action_settlements.total).toBe('number');
    expect(Array.isArray(res.body.active.rows)).toBe(true);
    expect(typeof res.body.active.total).toBe('number');
    expect(Array.isArray(res.body.fleet.by_availability)).toBe(true);
    expect(res.body.fleet.by_category).toBeUndefined();
    expect(Array.isArray(res.body.revenue_30d)).toBe(true);
  });

  // Content-correctness checks go straight at the db function with a big
  // limit, not through the endpoint's PREVIEW_LIMIT=6 preview: vitest runs
  // every test file in parallel against one shared DB (the parallel-tests
  // rule — no global assertions), and other suites' own Active/Overdue
  // fixtures can easily fill a 6-row preview and crowd a specific fixture out
  // without that being a real defect. Only the true-count/shape/ordering
  // assertions below exercise the live endpoint, since those hold regardless
  // of how many other rows exist.
  it('action_returns includes the due-today fixture with attention_status "Due today" and no days_overdue', async () => {
    const rows = await dashboardDb.listActionReturns(pool, { limit: 1000 });
    const row = rows.find((r) => r.rental_id === rentalIds.dueToday);
    expect(row).toBeTruthy();
    expect(row.attention_status).toBe('Due today');
    expect(row.days_overdue).toBeFalsy();
    expect(row.item_count).toBe(1);
  });

  it('action_returns includes the backdated overdue fixture with attention_status "Overdue" and days_overdue >= 1', async () => {
    const rows = await dashboardDb.listActionReturns(pool, { limit: 1000 });
    const row = rows.find((r) => r.rental_id === rentalIds.overdue);
    expect(row).toBeTruthy();
    expect(row.attention_status).toBe('Overdue');
    expect(row.days_overdue).toBeGreaterThanOrEqual(1);
  });

  it('action_returns excludes the already-returned awaiting fixture', async () => {
    const rows = await dashboardDb.listActionReturns(pool, { limit: 1000 });
    expect(rows.find((r) => r.rental_id === rentalIds.awaiting)).toBeFalsy();
  });

  it('action_returns.total is a true count, at least the two fixtures that must be in it', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // A floor, never an exact count — other suites can have their own
    // Active/Overdue rentals in flight concurrently.
    expect(res.body.action_returns.total).toBeGreaterThanOrEqual(2);
  });

  it('every Overdue action_returns row sorts ahead of every Due-today row (urgency order)', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // No Overdue row may appear after a row that isn't Overdue — i.e. once
    // the list leaves the Overdue block, it never returns to it.
    const statuses = res.body.action_returns.rows.map((r) => r.attention_status);
    const firstNonOverdue = statuses.findIndex((s) => s !== 'Overdue');
    const lateOverdue = firstNonOverdue === -1 ? -1 : statuses.slice(firstNonOverdue).indexOf('Overdue');
    expect(lateOverdue).toBe(-1);
  });

  // Crowding regression: the whole reason action_returns/active were split
  // into separate queries with separate LIMITs is that a merged feed's
  // single LIMIT let Overdue rows push a healthy Active rental off the end.
  // This fixture set deliberately has an Overdue row present alongside the
  // healthy-active row. Content correctness is checked against the db
  // functions directly with a big limit (see the comment above) — but the
  // regression this guards against is specifically about the bounded preview,
  // so it's also worth confirming the live endpoint's own PREVIEW_LIMIT=6
  // action_returns preview never contains this fixture (it never should,
  // being a healthy Active rental — that assertion holds regardless of
  // preview crowding).
  it('the healthy-active fixture appears in active.rows (queried directly), never in action_returns at any limit', async () => {
    const actionReturnRows = await dashboardDb.listActionReturns(pool, { limit: 1000 });
    expect(actionReturnRows.find((r) => r.rental_id === rentalIds.healthyActive)).toBeFalsy();

    const activeRows = await dashboardDb.listActiveRentals(pool, { limit: 1000 });
    const row = activeRows.find((r) => r.rental_id === rentalIds.healthyActive);
    expect(row).toBeTruthy();
    expect(row.expected_return_date).toBe(isoDate(14));
    expect(row.item_count).toBe(1);
    expect(row.attention_status).toBeUndefined();
    expect(row.days_overdue).toBeUndefined();

    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.action_returns.rows.find((r) => r.rental_id === rentalIds.healthyActive)).toBeFalsy();
  });

  it('active.total is a true count, at least the one fixture that must be in it', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    expect(res.body.active.total).toBeGreaterThanOrEqual(1);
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

  it('revenue_30d carries at least this fixture\'s own one-day charge on today', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    const today = res.body.revenue_30d.find((r) => r.day === isoDate(0));
    expect(today).toBeTruthy();
    // A floor, never an exact figure — other suites can also book revenue on
    // today's date concurrently. The dueToday fixture alone guarantees at
    // least one day's rate (100.00) landed on today.
    expect(Number(today.revenue)).toBeGreaterThanOrEqual(100);
  });

  it('action_settlements includes the returned-but-unsettled fixture as "Awaiting settlement", carrying its still-Held deposit', async () => {
    // Direct db call, big limit — same crowding rationale as the
    // action_returns content checks above.
    const rows = await dashboardDb.listSettlementQueue(pool, { limit: 1000 });
    const row = rows.find((r) => r.rental_id === rentalIds.awaiting);
    expect(row).toBeTruthy();
    expect(row.settlement_status).toBe('Awaiting settlement');
    expect(row.actual_return_date).toBeTruthy();
    expect(Number(row.amount)).toBe(500);
  });

  it('action_settlements reads the penalty-pending fixture as "Penalty pending", not "Awaiting settlement"', async () => {
    const rows = await dashboardDb.listSettlementQueue(pool, { limit: 1000 });
    const row = rows.find((r) => r.rental_id === rentalIds.penaltyPending);
    expect(row).toBeTruthy();
    expect(row.settlement_status).toBe('Penalty pending');
    expect(row.actual_return_date).toBeTruthy();
  });

  it('a Balance-owed row carries its rental\'s real return date, not a blank', async () => {
    // Straight at the db function with a big limit — the endpoint's LIMIT
    // preview could crowd this fixture out on a shared/seeded DB, and what's
    // under test is the union's column carry-through, not the preview bound.
    const rows = await dashboardDb.listSettlementQueue(pool, { limit: 1000 });
    const row = rows.find((r) => r.rental_id === rentalIds.balance && r.settlement_status === 'Balance owed');
    expect(row).toBeTruthy();
    // The fixture rental really was returned — a NULL here would make the
    // dashboard read a returned rental as "— cancelled".
    expect(row.actual_return_date).toBeTruthy();
    expect(row.amount).toBe('123.45');
  });

  it('the awaiting fixture is in no action_returns row — a Held deposit is counted once, not twice', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    expect(res.body.action_returns.rows.find((r) => r.rental_id === rentalIds.awaiting)).toBeFalsy();
  });

  it('every action_settlements row is Awaiting settlement, Penalty pending, or Balance owed', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    for (const row of res.body.action_settlements.rows) {
      expect(['Awaiting settlement', 'Penalty pending', 'Balance owed']).toContain(row.settlement_status);
      expect(row.customer_name).toBeTruthy();
      expect(Number(row.amount)).toBeGreaterThan(0);
    }
  });

  it('every Awaiting-group row (Awaiting settlement or Penalty pending) sorts ahead of every Balance-owed row', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // Once a Balance-owed row is seen, no later row may belong to the
    // Awaiting group — i.e. the list never returns to that group after
    // leaving it. (A naive "everything before the first Balance-owed row is
    // Awaiting" check is vacuously true when Balance owed sorts first, so it
    // would not catch a reversed sort_order — this checks the other
    // direction instead.)
    const statuses = res.body.action_settlements.rows.map((r) => r.settlement_status);
    const firstBalance = statuses.indexOf('Balance owed');
    const lateAwaiting =
      firstBalance === -1
        ? -1
        : statuses.slice(firstBalance).findIndex((s) => s === 'Awaiting settlement' || s === 'Penalty pending');
    expect(lateAwaiting).toBe(-1);
  });

  it('action_settlements.total is a true count, at least the two fixtures that must be in it', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    expect(res.body.action_settlements.total).toBeGreaterThanOrEqual(2);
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
});
