import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

let agent;

beforeAll(async () => {
  agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  expect(res.status).toBe(200);
});

// Lazy-flip proof rows — inserted directly via the pool, FK-valid
// against seeded customer 1 / staff 1. The `chk_rentals_expected` CHECK
// requires expected_return_date >= DATE(rental_date), so both dates are
// backdated well into the past.
const insertedRentalIds = [];

afterAll(async () => {
  if (insertedRentalIds.length > 0) {
    await pool.query('DELETE FROM Rentals WHERE rental_id IN (?)', [insertedRentalIds]);
  }
  await sessionStore.close();
  await pool.end();
});

describe('rentals endpoints require auth', () => {
  it('401 without a session on all five endpoints', async () => {
    const noSession = request(app);
    const results = await Promise.all([
      noSession.get('/api/rentals'),
      noSession.get('/api/rentals/overdue'),
      noSession.get('/api/rentals/1'),
      noSession.get('/api/customers/1/rentals'),
      noSession.get('/api/inventory/1/history'),
    ]);
    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });
});

describe('GET /api/rentals', () => {
  it('returns seeded rentals with customer_name, item_count, total_amount; newest first', async () => {
    const res = await agent.get('/api/rentals');
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(7);

    const rental2 = res.body.find((r) => r.rental_id === 2);
    expect(rental2).toBeTruthy();
    expect(rental2.customer_name).toBe('Mark Villanueva');
    expect(rental2.item_count).toBe(2);
    expect(rental2.total_amount).toBe('12950.00');

    const dates = res.body.map((r) => r.rental_date);
    const sorted = [...dates].sort().reverse();
    expect(dates).toEqual(sorted);
  });

  it('?status=Returned -> only Returned rows; ?status=Bogus -> 400; ?customer=2 -> exactly rentals 2 and 7', async () => {
    const returned = await agent.get('/api/rentals?status=Returned');
    expect(returned.status).toBe(200);
    expect(returned.body.length).toBeGreaterThan(0);
    expect(returned.body.every((r) => r.status === 'Returned')).toBe(true);

    const bogus = await agent.get('/api/rentals?status=Bogus');
    expect(bogus.status).toBe(400);

    const byCustomer = await agent.get('/api/rentals?customer=2');
    expect(byCustomer.status).toBe(200);
    expect(byCustomer.body.map((r) => r.rental_id).sort()).toEqual([2, 7]);
  });
});

describe('GET /api/rentals/overdue', () => {
  it('includes seeded rental 2 with days_overdue >= 1 and no Active/Returned rows', async () => {
    const res = await agent.get('/api/rentals/overdue');
    expect(res.status).toBe(200);

    const rental2 = res.body.find((r) => r.rental_id === 2);
    expect(rental2).toBeTruthy();
    expect(rental2.days_overdue).toBeGreaterThanOrEqual(1);

    expect(res.body.every((r) => r.status === 'Overdue')).toBe(true);
  });
});

describe('lazy-flip proof', () => {
  it('an Active + past-due row flips to Overdue on the next read; Reserved/Cancelled stay inert; seeded Returned rental 4 never regresses', async () => {
    const [activeResult] = await pool.query(
      `INSERT INTO Rentals (customer_id, staff_id, rental_date, expected_return_date, actual_return_date, status, total_amount, notes)
       VALUES (1, 1, '2020-01-01 09:00:00', '2020-01-05', NULL, 'Active', 100.00, 'lazy-flip test row')`
    );
    const [reservedResult] = await pool.query(
      `INSERT INTO Rentals (customer_id, staff_id, rental_date, expected_return_date, actual_return_date, status, total_amount, notes)
       VALUES (1, 1, '2020-01-01 09:00:00', '2020-01-05', NULL, 'Reserved', 100.00, 'lazy-flip test row')`
    );
    const [cancelledResult] = await pool.query(
      `INSERT INTO Rentals (customer_id, staff_id, rental_date, expected_return_date, actual_return_date, status, total_amount, notes)
       VALUES (1, 1, '2020-01-01 09:00:00', '2020-01-05', NULL, 'Cancelled', 100.00, 'lazy-flip test row')`
    );
    insertedRentalIds.push(activeResult.insertId, reservedResult.insertId, cancelledResult.insertId);

    const res = await agent.get('/api/rentals');
    expect(res.status).toBe(200);

    const byId = Object.fromEntries(res.body.map((r) => [r.rental_id, r]));
    expect(byId[activeResult.insertId].status).toBe('Overdue');
    expect(byId[reservedResult.insertId].status).toBe('Reserved');
    expect(byId[cancelledResult.insertId].status).toBe('Cancelled');
    expect(byId[4].status).toBe('Returned');
  });
});

describe('GET /api/rentals/:id', () => {
  it('seeded returned-late rental 4 -> items, deposit, penalty snapshots; 404/400 cases', async () => {
    const res = await agent.get('/api/rentals/4');
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBe(1);
    expect(res.body.items[0].daily_rate).toBe('450.00');
    expect(res.body.items[0].line_subtotal).toBe('2250.00');

    expect(res.body.deposit.status).toBe('Partial Refund');
    expect(res.body.deposit.refund_amount).toBe('4550.00');

    expect(res.body.penalty.status).toBe('Resolved');
    expect(res.body.penalty.days_overdue).toBe(3);
    expect(res.body.penalty.penalty_amount).toBe('450.00');
    expect(res.body.penalty.resolution_method).toBe('Deposit Deduction');

    const notFound = await agent.get('/api/rentals/999999');
    expect(notFound.status).toBe(404);

    const badId = await agent.get('/api/rentals/abc');
    expect(badId.status).toBe(400);
  });
});

describe('GET /api/customers/:id/rentals', () => {
  it('customer 2 -> 2 rows; missing customer -> 404', async () => {
    const res = await agent.get('/api/customers/2/rentals');
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(2);
    expect(res.body.map((r) => r.rental_id).sort()).toEqual([2, 7]);

    const notFound = await agent.get('/api/customers/9999/rentals');
    expect(notFound.status).toBe(404);
  });
});

describe('GET /api/inventory/:id/history', () => {
  it('unit 2 -> includes rental 2 line with snapshots; missing unit -> 404', async () => {
    const res = await agent.get('/api/inventory/2/history');
    expect(res.status).toBe(200);
    const line = res.body.find((r) => r.rental_id === 2);
    expect(line).toBeTruthy();
    expect(line.daily_rate).toBe('1100.00');
    expect(line.line_subtotal).toBe('7700.00');

    const notFound = await agent.get('/api/inventory/9999/history');
    expect(notFound.status).toBe(404);
  });
});
