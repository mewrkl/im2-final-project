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

describe('penalties endpoints require auth', () => {
  it('401 without a session on all three endpoint shapes', async () => {
    const noSession = request(app);
    const results = await Promise.all([
      noSession.get('/api/penalties'),
      noSession.get('/api/penalties/1'),
      noSession.post('/api/penalties/1/resolve').send({ status: 'Waived' }),
    ]);
    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });
});

describe('GET /api/penalties', () => {
  it('no param -> empty against pure seed (default filter proof, no Pending rows seeded)', async () => {
    const res = await agent.get('/api/penalties');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('?status=all -> 2 rows with generated penalty_amount 450.00 / 600.00', async () => {
    const res = await agent.get('/api/penalties?status=all');
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(2);
    const amounts = res.body.map((p) => p.penalty_amount).sort();
    expect(amounts).toEqual(['450.00', '600.00']);
  });

  it('?status=Waived -> penalty 2 with resolution_method null', async () => {
    const res = await agent.get('/api/penalties?status=Waived');
    expect(res.status).toBe(200);
    expect(res.body.map((p) => p.penalty_id)).toEqual([2]);
    expect(res.body[0].resolution_method).toBeNull();
  });

  it('?status=Bogus -> 400', async () => {
    const res = await agent.get('/api/penalties?status=Bogus');
    expect(res.status).toBe(400);
  });
});

describe('GET /api/penalties/:id', () => {
  it('penalty 1 -> rental context, 404/400 cases', async () => {
    const res = await agent.get('/api/penalties/1');
    expect(res.status).toBe(200);
    expect(res.body.rental_id).toBe(4);
    expect(res.body.status).toBe('Resolved');

    const notFound = await agent.get('/api/penalties/999999');
    expect(notFound.status).toBe(404);

    const badId = await agent.get('/api/penalties/abc');
    expect(badId.status).toBe(400);
  });
});

describe('POST /api/penalties/:id/resolve', () => {
  // Uses rental 6 (Returned, no seeded penalty row -> uq_penalty_rental
  // free) rather than rental 5, to keep this file's
  // insert/delete from racing deposits.test.js's own rental-5 Pending-penalty
  // insert if Vitest schedules the two files concurrently (both hit the
  // same 1:1 unique constraint otherwise). The math (days x rate) is
  // identical regardless of which eligible rental hosts it.
  it('insert Pending penalty (rental 6, 2 days x 150) -> appears in default view at 300.00; resolve -> 200; re-resolve -> 409', async () => {
    const [inserted] = await pool.query(
      `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate, status) VALUES (6, 2, 150.00, 'Pending')`
    );
    const penaltyId = inserted.insertId;

    try {
      const listRes = await agent.get('/api/penalties');
      expect(listRes.status).toBe(200);
      const row = listRes.body.find((p) => p.penalty_id === penaltyId);
      expect(row).toBeTruthy();
      expect(row.penalty_amount).toBe('300.00');

      const resolveRes = await agent
        .post(`/api/penalties/${penaltyId}/resolve`)
        .send({ status: 'Resolved', resolution_method: 'Separate Payment' });
      expect(resolveRes.status).toBe(200);
      expect(resolveRes.body.status).toBe('Resolved');
      expect(resolveRes.body.resolution_method).toBe('Separate Payment');

      const again = await agent
        .post(`/api/penalties/${penaltyId}/resolve`)
        .send({ status: 'Resolved', resolution_method: 'Separate Payment' });
      expect(again.status).toBe(409);
    } finally {
      await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [penaltyId]);
    }
  });

  describe('D2 validation (fresh Pending row per case, cleaned up after)', () => {
    async function insertPendingOnRentalSix() {
      const [result] = await pool.query(
        `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate, status) VALUES (6, 1, 150.00, 'Pending')`
      );
      return result.insertId;
    }

    it('Resolved without resolution_method -> 422', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent.post(`/api/penalties/${id}/resolve`).send({ status: 'Resolved' });
        expect(res.status).toBe(422);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('Waived with a resolution_method -> 422', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent
          .post(`/api/penalties/${id}/resolve`)
          .send({ status: 'Waived', resolution_method: 'Deposit Deduction' });
        expect(res.status).toBe(422);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it("status:'Pending' -> 400", async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent.post(`/api/penalties/${id}/resolve`).send({ status: 'Pending' });
        expect(res.status).toBe(400);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('unknown resolution_method -> 400 or 422', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent
          .post(`/api/penalties/${id}/resolve`)
          .send({ status: 'Resolved', resolution_method: 'Bitcoin' });
        expect([400, 422]).toContain(res.status);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });
  });

  it('seeded penalty 1 (already Resolved) -> 409, untouched', async () => {
    const before = await agent.get('/api/penalties/1');

    const res = await agent
      .post('/api/penalties/1/resolve')
      .send({ status: 'Resolved', resolution_method: 'Separate Payment' });
    expect(res.status).toBe(409);

    const after = await agent.get('/api/penalties/1');
    expect(after.body).toEqual(before.body);
  });
});
