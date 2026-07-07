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

// Checkout (F8) writes real Rentals/Rental_Items/Deposits rows and flips
// Inventory.availability — tracked here so afterAll can undo both without
// requiring a reseed between test files.
const checkoutRentalIds = [];
const consumedUnitIds = [];

// Formats today + `offsetDays` as YYYY-MM-DD without ever doing day math on
// dateStrings from the API (this is test-only request-payload construction,
// not app code — ADR-0006 governs the server, not test fixtures).
function isoDate(offsetDays) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

afterAll(async () => {
  if (checkoutRentalIds.length > 0) {
    // Deposits carries ON DELETE RESTRICT (protects the financial record) —
    // it must be deleted before its Rentals row.
    await pool.query('DELETE FROM Deposits WHERE rental_id IN (?)', [checkoutRentalIds]);
    await pool.query('DELETE FROM Rentals WHERE rental_id IN (?)', [checkoutRentalIds]);
  }
  if (consumedUnitIds.length > 0) {
    await pool.query("UPDATE Inventory SET availability = 'Available' WHERE inventory_id IN (?)", [
      consumedUnitIds,
    ]);
  }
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

  it('POST /api/rentals -> 401 without a session', async () => {
    const res = await request(app)
      .post('/api/rentals')
      .send({ customer_id: 1, items: [{ inventory_id: 3 }], expected_return_date: isoDate(3), deposit_method: 'Cash' });
    expect(res.status).toBe(401);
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

describe('POST /api/rentals (checkout)', () => {
  it('happy path, multi-item -> 201 with rental_id/total_amount/deposit_id/deposit_amount; DB matches D7/D8', async () => {
    const res = await agent.post('/api/rentals').send({
      customer_id: 1,
      items: [{ inventory_id: 3, checkout_condition: 'Good' }, { inventory_id: 4 }],
      expected_return_date: isoDate(3),
      deposit_method: 'Cash',
    });

    expect(res.status).toBe(201);
    checkoutRentalIds.push(res.body.rental_id);
    consumedUnitIds.push(3, 4);

    expect(res.body.rental_id).toBeTruthy();
    expect(res.body.status).toBe('Active');
    expect(res.body.total_amount).toBe('5100.00'); // (1000*3) + (700*3)
    expect(res.body.deposit_id).toBeTruthy();
    expect(res.body.deposit_amount).toBe('21000.00'); // 13000 + 8000

    const [rentalRows] = await pool.query('SELECT * FROM Rentals WHERE rental_id = ?', [res.body.rental_id]);
    expect(rentalRows[0].status).toBe('Active');
    expect(rentalRows[0].staff_id).toBe(1); // admin, the logged-in session user

    const [itemRows] = await pool.query(
      'SELECT * FROM Rental_Items WHERE rental_id = ? ORDER BY inventory_id',
      [res.body.rental_id]
    );
    expect(itemRows).toHaveLength(2);
    expect(itemRows[0].daily_rate).toBe('1000.00');
    expect(itemRows[0].line_subtotal).toBe('3000.00');
    expect(itemRows[1].daily_rate).toBe('700.00');
    expect(itemRows[1].line_subtotal).toBe('2100.00');

    const [depositRows] = await pool.query('SELECT * FROM Deposits WHERE rental_id = ?', [res.body.rental_id]);
    expect(depositRows[0].status).toBe('Held');
    expect(depositRows[0].method).toBe('Cash');
    expect(depositRows[0].amount).toBe('21000.00');

    const [unitRows] = await pool.query('SELECT inventory_id, availability FROM Inventory WHERE inventory_id IN (3, 4)');
    expect(unitRows.every((r) => r.availability === 'Rented Out')).toBe(true);
  });

  it('same-day minimum (A6): expected_return_date = today -> 201, line_subtotal = 1 x daily_rate', async () => {
    const res = await agent.post('/api/rentals').send({
      customer_id: 1,
      items: [{ inventory_id: 6 }],
      expected_return_date: isoDate(0),
      deposit_method: 'GCash',
    });

    expect(res.status).toBe(201);
    checkoutRentalIds.push(res.body.rental_id);
    consumedUnitIds.push(6);

    const [itemRows] = await pool.query('SELECT * FROM Rental_Items WHERE rental_id = ?', [res.body.rental_id]);
    expect(itemRows[0].daily_rate).toBe('450.00');
    expect(itemRows[0].line_subtotal).toBe('450.00');
  });

  it('deposit override (D7): override amount (!= computed sum) is what lands in Deposits.amount', async () => {
    const res = await agent.post('/api/rentals').send({
      customer_id: 1,
      items: [{ inventory_id: 7 }],
      expected_return_date: isoDate(2),
      deposit_method: 'Cash',
      deposit_override: 9999.0,
    });

    expect(res.status).toBe(201);
    checkoutRentalIds.push(res.body.rental_id);
    consumedUnitIds.push(7);
    expect(res.body.deposit_amount).toBe('9999.00');

    const [depositRows] = await pool.query('SELECT amount FROM Deposits WHERE rental_id = ?', [res.body.rental_id]);
    expect(depositRows[0].amount).toBe('9999.00');
  });

  it('override of 0 -> deposit amount is exactly 0.00, not the computed sum', async () => {
    const res = await agent.post('/api/rentals').send({
      customer_id: 1,
      items: [{ inventory_id: 12 }],
      expected_return_date: isoDate(1),
      deposit_method: 'Cash',
      deposit_override: 0,
    });

    expect(res.status).toBe(201);
    checkoutRentalIds.push(res.body.rental_id);
    consumedUnitIds.push(12);
    expect(res.body.deposit_amount).toBe('0.00');
  });

  it('double-booking, sequential: seeded Rented Out unit -> 409, nothing written', async () => {
    const [[before]] = await pool.query('SELECT COUNT(*) AS n FROM Rentals');

    const res = await agent.post('/api/rentals').send({
      customer_id: 1,
      items: [{ inventory_id: 1 }], // seeded Rented Out (rental 1)
      expected_return_date: isoDate(3),
      deposit_method: 'Cash',
    });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/CN-R6M2-001/);

    const [[after]] = await pool.query('SELECT COUNT(*) AS n FROM Rentals');
    expect(after.n).toBe(before.n);

    const [unitRows] = await pool.query('SELECT availability FROM Inventory WHERE inventory_id = 1');
    expect(unitRows[0].availability).toBe('Rented Out');
  });

  it('double-booking, concurrent: two simultaneous checkouts of the same Available unit -> exactly one 201 and one 409', async () => {
    const [[before]] = await pool.query('SELECT COUNT(*) AS n FROM Rentals');

    const payload = {
      customer_id: 1,
      items: [{ inventory_id: 8 }],
      expected_return_date: isoDate(2),
      deposit_method: 'Cash',
    };

    const [resA, resB] = await Promise.all([
      agent.post('/api/rentals').send(payload),
      agent.post('/api/rentals').send(payload),
    ]);

    const winner = resA.status === 201 ? resA : resB;
    if (winner.body?.rental_id) {
      checkoutRentalIds.push(winner.body.rental_id);
    }
    consumedUnitIds.push(8);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const [itemRows] = await pool.query('SELECT rental_id FROM Rental_Items WHERE inventory_id = 8');
    expect(itemRows).toHaveLength(1);
    expect(itemRows[0].rental_id).toBe(winner.body.rental_id);

    const [[after]] = await pool.query('SELECT COUNT(*) AS n FROM Rentals');
    expect(after.n).toBe(before.n + 1); // only the winner wrote a rental

    const [depositRows] = await pool.query('SELECT deposit_id FROM Deposits WHERE rental_id = ?', [
      winner.body.rental_id,
    ]);
    expect(depositRows).toHaveLength(1); // the loser wrote no orphan deposit either
  });

  it('inactive customer (D10) -> 422, nothing written', async () => {
    const [[before]] = await pool.query('SELECT COUNT(*) AS n FROM Rentals');

    const res = await agent.post('/api/rentals').send({
      customer_id: 6, // seeded inactive (Ramon Aquino)
      items: [{ inventory_id: 10 }],
      expected_return_date: isoDate(2),
      deposit_method: 'Cash',
    });

    expect(res.status).toBe(422);

    const [[after]] = await pool.query('SELECT COUNT(*) AS n FROM Rentals');
    expect(after.n).toBe(before.n);

    const [unitRows] = await pool.query('SELECT availability FROM Inventory WHERE inventory_id = 10');
    expect(unitRows[0].availability).toBe('Available');
  });

  describe('validation -> 400 (and 404/422 for unknown ids)', () => {
    const basePayload = () => ({
      customer_id: 1,
      items: [{ inventory_id: 14 }],
      expected_return_date: isoDate(3),
      deposit_method: 'Cash',
    });

    it('empty items array -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), items: [] });
      expect(res.status).toBe(400);
    });

    it('duplicate inventory_ids -> 400', async () => {
      const res = await agent
        .post('/api/rentals')
        .send({ ...basePayload(), items: [{ inventory_id: 14 }, { inventory_id: 14 }] });
      expect(res.status).toBe(400);
    });

    it('missing date -> 400', async () => {
      const { expected_return_date, ...rest } = basePayload();
      const res = await agent.post('/api/rentals').send(rest);
      expect(res.status).toBe(400);
    });

    it('bad date format -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), expected_return_date: '07/10/2026' });
      expect(res.status).toBe(400);
    });

    it('past date -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), expected_return_date: isoDate(-1) });
      expect(res.status).toBe(400);
    });

    it('date more than 1 year out -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), expected_return_date: isoDate(400) });
      expect(res.status).toBe(400);
    });

    it('missing deposit_method -> 400', async () => {
      const { deposit_method, ...rest } = basePayload();
      const res = await agent.post('/api/rentals').send(rest);
      expect(res.status).toBe(400);
    });

    it('invalid deposit_method -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), deposit_method: 'Bitcoin' });
      expect(res.status).toBe(400);
    });

    it('negative deposit_override -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), deposit_override: -1 });
      expect(res.status).toBe(400);
    });

    it('unknown inventory_id -> 404', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), items: [{ inventory_id: 999999 }] });
      expect(res.status).toBe(404);
    });

    it('unknown customer_id -> 422', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), customer_id: 999999 });
      expect(res.status).toBe(422);
    });
  });
});
