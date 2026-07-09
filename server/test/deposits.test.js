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

afterAll(async () => {
  await sessionStore.close();
  await pool.end();
});

/**
 * Restores seeded Deposit 2 (rental 2, Overdue) to its exact seed row —
 * several tests below resolve it and must leave the pre-commit reseed
 * backstop unnecessary for the common case.
 */
async function restoreDeposit2() {
  await pool.query(
    `UPDATE Deposits
        SET status = 'Held', refund_amount = NULL, method = 'GCash', resolved_at = NULL,
            notes = 'Staff override: rounded up from computed 23,000.00 sum to cover combined high-value pair'
      WHERE deposit_id = 2`
  );
}

describe('deposits endpoints require auth', () => {
  it('401 without a session on all four endpoint shapes', async () => {
    const noSession = request(app);
    const results = await Promise.all([
      noSession.get('/api/deposits'),
      noSession.get('/api/deposits/1'),
      noSession.get('/api/deposits/1/suggestion'),
      noSession.post('/api/deposits/1/resolve').send({ status: 'Forfeited' }),
    ]);
    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });
});

describe('GET /api/deposits', () => {
  it('seeded deposits 1 and 2 (both Held) are present, oldest first; every default-view row is Held', async () => {
    // Scoped to ids 1/2 rather than the exact global list — vitest runs
    // test files in parallel against the same live DB, and any other file's
    // checkout creates its own Held deposit alongside these.
    const res = await agent.get('/api/deposits?pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(100);
    expect(typeof res.body.total).toBe('number');
    expect(res.body.rows.every((d) => d.status === 'Held')).toBe(true);

    const ids = res.body.rows.map((d) => d.deposit_id);
    expect(ids).toContain(1);
    expect(ids).toContain(2);
    expect(ids.indexOf(1)).toBeLessThan(ids.indexOf(2));

    const dep1 = res.body.rows.find((d) => d.deposit_id === 1);
    expect(dep1.customer_name).toBeTruthy();
    expect(dep1.rental_status).toBe('Active');

    const dep2 = res.body.rows.find((d) => d.deposit_id === 2);
    expect(dep2.rental_status).toBe('Overdue');

    const createdAts = res.body.rows.map((d) => d.created_at);
    expect(createdAts).toEqual([...createdAts].sort());
  });

  it('?status=all -> all 7 seeded deposits', async () => {
    const res = await agent.get('/api/deposits?status=all&pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBeGreaterThanOrEqual(7);
  });

  it('?status=Forfeited -> exactly deposit 6', async () => {
    const res = await agent.get('/api/deposits?status=Forfeited');
    expect(res.status).toBe(200);
    expect(res.body.rows.map((d) => d.deposit_id)).toEqual([6]);
  });

  it('?status=Bogus -> 400', async () => {
    const res = await agent.get('/api/deposits?status=Bogus');
    expect(res.status).toBe(400);
  });

  it('?page=&pageSize= paginates and clamps; junk -> 400', async () => {
    const res = await agent.get('/api/deposits?status=all&page=1&pageSize=2');
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBe(2);

    const clamped = await agent.get('/api/deposits?pageSize=99999');
    expect(clamped.body.pageSize).toBe(100);

    const junk = await agent.get('/api/deposits?page=abc');
    expect(junk.status).toBe(400);
  });
});

describe('GET /api/deposits/:id', () => {
  it('deposit 4 -> amount 5000.00, Partial Refund, refund 4550.00, rental 4 context; 404/400 cases', async () => {
    const res = await agent.get('/api/deposits/4');
    expect(res.status).toBe(200);
    expect(res.body.amount).toBe('5000.00');
    expect(res.body.status).toBe('Partial Refund');
    expect(res.body.refund_amount).toBe('4550.00');
    expect(res.body.rental_id).toBe(4);
    expect(res.body.rental_status).toBe('Returned');

    const notFound = await agent.get('/api/deposits/999999');
    expect(notFound.status).toBe(404);

    const badId = await agent.get('/api/deposits/abc');
    expect(badId.status).toBe(400);
  });
});

describe('GET /api/deposits/:id/suggestion (A7 ground truth)', () => {
  it('deposit 4 -> penalty_due 450.00, damage 0, suggested 4550.00', async () => {
    const res = await agent.get('/api/deposits/4/suggestion');
    expect(res.status).toBe(200);
    expect(res.body.deposit_amount).toBe('5000.00');
    expect(res.body.penalty_due).toBe('450.00');
    expect(res.body.damage_charges).toBe('0.00');
    expect(res.body.suggested_refund).toBe('4550.00');
    expect(res.body.uncovered).toBe('0.00');
  });

  it('deposit 5 -> penalty_due 0, damage 500.00, suggested 1500.00', async () => {
    const res = await agent.get('/api/deposits/5/suggestion');
    expect(res.status).toBe(200);
    expect(res.body.penalty_due).toBe('0.00');
    expect(res.body.damage_charges).toBe('500.00');
    expect(res.body.suggested_refund).toBe('1500.00');
  });

  it('deposit 7 (waived penalty must not reduce refund) -> penalty_due 0.00, suggested 1000.00', async () => {
    const res = await agent.get('/api/deposits/7/suggestion');
    expect(res.status).toBe(200);
    expect(res.body.penalty_due).toBe('0.00');
    expect(res.body.suggested_refund).toBe('1000.00');
  });

  it('clamp case: a Pending penalty on rental 5 (20 days x 150 = 3000) clamps deposit 5 suggestion to 0, uncovered 1500', async () => {
    const [result] = await pool.query(
      `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate, status) VALUES (5, 20, 150.00, 'Pending')`
    );
    try {
      const res = await agent.get('/api/deposits/5/suggestion');
      expect(res.status).toBe(200);
      expect(res.body.penalty_due).toBe('3000.00');
      expect(res.body.damage_charges).toBe('500.00');
      expect(res.body.suggested_refund).toBe('0.00');
      expect(res.body.uncovered).toBe('1500.00');
    } finally {
      await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [result.insertId]);
    }
  });
});

describe('POST /api/deposits/:id/resolve', () => {
  it('rental-state guard: deposit 1 (rental 1 Active) -> 409, row still Held', async () => {
    const res = await agent.post('/api/deposits/1/resolve').send({ status: 'Forfeited' });
    expect(res.status).toBe(409);

    const [rows] = await pool.query('SELECT status FROM Deposits WHERE deposit_id = 1');
    expect(rows[0].status).toBe('Held');
  });

  it('deposit 2 (rental 2 Overdue): Forfeited -> 200, refund 0.00, resolved_at set; re-resolve -> 409', async () => {
    const res = await agent.post('/api/deposits/2/resolve').send({ status: 'Forfeited' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('Forfeited');
    expect(res.body.refund_amount).toBe('0.00');
    expect(res.body.resolved_at).toBeTruthy();

    const again = await agent.post('/api/deposits/2/resolve').send({ status: 'Forfeited' });
    expect(again.status).toBe(409);

    await restoreDeposit2();
  });

  describe('validation', () => {
    it("status:'Held' -> 400 (not a resolve target)", async () => {
      const res = await agent.post('/api/deposits/1/resolve').send({ status: 'Held' });
      expect(res.status).toBe(400);
    });

    it('Partial with refund_amount 0 -> 422', async () => {
      const res = await agent.post('/api/deposits/1/resolve').send({ status: 'Partial Refund', refund_amount: 0, method: 'Cash' });
      expect(res.status).toBe(422);
    });

    it('Partial with refund_amount equal to amount -> 422', async () => {
      const res = await agent
        .post('/api/deposits/1/resolve')
        .send({ status: 'Partial Refund', refund_amount: 15000.0, method: 'Cash' });
      expect(res.status).toBe(422);
    });

    it('Partial with refund_amount missing -> 422', async () => {
      const res = await agent.post('/api/deposits/1/resolve').send({ status: 'Partial Refund', method: 'Cash' });
      expect(res.status).toBe(422);
    });

    it('Full Refund with a contradicting refund_amount -> 422', async () => {
      const res = await agent
        .post('/api/deposits/1/resolve')
        .send({ status: 'Full Refund', refund_amount: 1.0, method: 'Cash' });
      expect(res.status).toBe(422);
    });

    it('Full Refund without method -> 422', async () => {
      const res = await agent.post('/api/deposits/1/resolve').send({ status: 'Full Refund' });
      expect(res.status).toBe(422);
    });

    it('Partial Refund without method -> 422', async () => {
      const res = await agent
        .post('/api/deposits/1/resolve')
        .send({ status: 'Partial Refund', refund_amount: 500 });
      expect(res.status).toBe(422);
    });

    it('bad method value -> 400 or 422', async () => {
      const res = await agent
        .post('/api/deposits/1/resolve')
        .send({ status: 'Full Refund', method: 'Bitcoin' });
      expect([400, 422]).toContain(res.status);
    });
  });

  it('happy Partial path on deposit 2: mid refund + method + notes -> response matches; restored after', async () => {
    const res = await agent.post('/api/deposits/2/resolve').send({
      status: 'Partial Refund',
      refund_amount: 10000.0,
      method: 'Cash',
      notes: 'Partial refund test',
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('Partial Refund');
    expect(res.body.refund_amount).toBe('10000.00');
    expect(res.body.method).toBe('Cash');
    expect(res.body.notes).toBe('Partial refund test');
    expect(res.body.resolved_at).toBeTruthy();

    await restoreDeposit2();
  });
});
