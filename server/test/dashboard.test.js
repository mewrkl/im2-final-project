import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

let agent;

const UNIT_IDS = {};
const rentalIds = {};

// Formats today + `offsetDays` on the LOCAL calendar, never UTC — this must
// agree with the DB server's local clock the same way rentals.test.js's
// isoDate does, since due_today/overdue both compare against CURDATE().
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
  const specs = ['dueToday', 'overdue', 'awaiting'];
  for (const name of specs) {
    const [result] = await pool.query(
      `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, deposit_amount, acquired_date)
       VALUES (1, ?, 'Dashboard Test Unit', 'Test Brand', 100.00, 500.00, '2026-01-01')`,
      [`DASHBOARD-TEST-${name}-${Date.now()}`]
    );
    UNIT_IDS[name] = result.insertId;
  }

  // Fixture 1: due today — Active, expected_return_date = today.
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

  it('response shape: counts are numbers >= 0, held_deposit_total is a decimal string', async () => {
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

    expect(Array.isArray(res.body.due_today)).toBe(true);
    expect(Array.isArray(res.body.overdue)).toBe(true);
    expect(Array.isArray(res.body.active)).toBe(true);
    expect(Array.isArray(res.body.awaiting_settlement)).toBe(true);
  });

  it('due_today includes the own fixture rental by id', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    const row = res.body.due_today.find((r) => r.rental_id === rentalIds.dueToday);
    expect(row).toBeTruthy();
    expect(row.item_count).toBe(1);
  });

  it('overdue includes the own backdated fixture by id, with days_overdue >= 1', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    const row = res.body.overdue.find((r) => r.rental_id === rentalIds.overdue);
    expect(row).toBeTruthy();
    expect(row.days_overdue).toBeGreaterThanOrEqual(1);
  });

  it('active includes the still-Active dueToday fixture by id, but not the now-Overdue fixture', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // markOverdue runs before this response is built, so by now the
    // backdated overdue fixture has flipped to status 'Overdue' and must
    // not appear in the Active list.
    const activeRow = res.body.active.find((r) => r.rental_id === rentalIds.dueToday);
    expect(activeRow).toBeTruthy();
    expect(activeRow.item_count).toBe(1);

    const overdueRow = res.body.active.find((r) => r.rental_id === rentalIds.overdue);
    expect(overdueRow).toBeFalsy();
  });

  it('outstanding_balances is at least the two seeded Outstanding deposits (6 and 22)', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // A floor, never an exact count — other suites can create/settle their
    // own Outstanding balances concurrently.
    expect(res.body.stats.outstanding_balances).toBeGreaterThanOrEqual(2);
  });

  it('awaiting_settlement includes the returned-but-unsettled fixture, carrying its still-Held deposit', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    const row = res.body.awaiting_settlement.find((r) => r.rental_id === rentalIds.awaiting);
    expect(row).toBeTruthy();
    expect(row.status).toBe('Returned');
    expect(row.actual_return_date).toBeTruthy();
    // The fixture unit's deposit_amount, held and untouched by the return.
    expect(Number(row.deposit_amount)).toBe(500);
  });

  it('the awaiting fixture is in no other list — a Held deposit is counted once, not twice', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // The Deposit column can only add up to the Held-deposits tile if the
    // out-on-rent tables and awaiting_settlement partition the Held deposits
    // rather than overlap. Checked against an own fixture by id, so parallel
    // suites cannot influence it.
    for (const list of ['active', 'due_today', 'overdue']) {
      expect(res.body[list].find((r) => r.rental_id === rentalIds.awaiting)).toBeFalsy();
    }
  });

  it('every awaiting_settlement row is a rental the server would let settle now', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // Mirrors deposits.service's RESOLVABLE_RENTAL_STATUSES: a row here is
    // actionable right now, not merely unfinished. Asserted as a property of
    // whatever rows came back — never a count — so concurrent suites settling
    // their own deposits cannot flake it.
    for (const row of res.body.awaiting_settlement) {
      expect(['Returned', 'Cancelled']).toContain(row.status);
      expect(Number(row.deposit_amount)).toBeGreaterThan(0);
      expect(row.customer_name).toBeTruthy();
    }
  });

  it('held_deposit_total is at least the own fixtures\' deposit total', async () => {
    const res = await agent.get('/api/dashboard');
    expect(res.status).toBe(200);

    // All three fixture units have deposit_amount 500.00, so together they
    // hold at least 1500.00 — the awaiting fixture counts too, since its
    // deposit stays Held through the return and is never settled. A floor,
    // never an exact total (parallel suites hold their own deposits
    // concurrently).
    expect(Number(res.body.stats.held_deposit_total)).toBeGreaterThanOrEqual(1500);
  });
});
