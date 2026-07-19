import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

let agent;
// A second, non-admin session: waiving is Administrator-only, so the gate
// needs a Staff caller to be provable at all.
let staffAgent;

beforeAll(async () => {
  agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  expect(res.status).toBe(200);

  staffAgent = request.agent(app);
  const staffRes = await staffAgent.post('/api/auth/login').send({ username: 'jcruz', password: 'staff123' });
  expect(staffRes.status).toBe(200);
});

afterAll(async () => {
  await sessionStore.close();
  await pool.end();
});

describe('penalties endpoints require auth', () => {
  it('401 without a session on all four endpoint shapes', async () => {
    const noSession = request(app);
    const results = await Promise.all([
      noSession.get('/api/penalties'),
      noSession.get('/api/penalties/summary'),
      noSession.get('/api/penalties/1'),
      noSession.post('/api/penalties/1/resolve').send({ status: 'Waived' }),
    ]);
    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });
});

describe('GET /api/penalties/summary', () => {
  it('ships every enum status in enum order, counts as numbers, money as DECIMAL strings', async () => {
    const res = await agent.get('/api/penalties/summary');
    expect(res.status).toBe(200);
    expect(res.body.by_status.map((row) => row.status)).toEqual(['Pending', 'Resolved', 'Waived']);
    for (const row of res.body.by_status) {
      expect(typeof row.count).toBe('number');
      expect(typeof row.amount_total).toBe('string');
    }
  });

  it('each card count equals the filtered list total it links to (one source of truth)', async () => {
    // Waived is the lowest-churn status across the parallel suites — the
    // other files' fixtures create/resolve Pending rows concurrently, so
    // asserting equality there would race.
    const summary = await agent.get('/api/penalties/summary');
    const waivedCard = summary.body.by_status.find((row) => row.status === 'Waived');

    const list = await agent.get('/api/penalties?status=Waived&pageSize=100');
    expect(list.status).toBe(200);
    expect(waivedCard.count).toBe(list.body.total);

    // And the sum matches the rows the table actually shows.
    const rowSum = list.body.rows.reduce((sum, row) => sum + Number(row.penalty_amount), 0);
    expect(Number(waivedCard.amount_total)).toBeCloseTo(rowSum, 2);
  });
});

describe('GET /api/penalties', () => {
  it('no param -> default view never includes seeded penalties 1/2 (Resolved/Waived, not Pending)', async () => {
    // Not asserting the whole array is empty — vitest runs test files in
    // parallel against the same live DB, and other files transiently insert
    // their own Pending rows. Seed penalties 1 and 2 are Resolved/Waived, so
    // they must never surface in the Pending-only default view regardless.
    const res = await agent.get('/api/penalties');
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(20);
    expect(typeof res.body.total).toBe('number');
    const ids = res.body.rows.map((p) => p.penalty_id);
    expect(ids).not.toContain(1);
    expect(ids).not.toContain(2);
    expect(res.body.rows.every((p) => p.status === 'Pending')).toBe(true);
  });

  it('?status=all -> includes seeded penalties 1 and 2 with generated penalty_amount 450.00 / 600.00', async () => {
    // Presence by id, not an exact row count — vitest runs test files in
    // parallel against the same live DB, and another file's late-return
    // fixture can transiently add its own Pending row to this unfiltered view.
    const res = await agent.get('/api/penalties?status=all&pageSize=100');
    expect(res.status).toBe(200);
    const p1 = res.body.rows.find((p) => p.penalty_id === 1);
    const p2 = res.body.rows.find((p) => p.penalty_id === 2);
    expect(p1).toBeTruthy();
    expect(p2).toBeTruthy();
    expect(p1.penalty_amount).toBe('450.00');
    expect(p2.penalty_amount).toBe('600.00');
  });

  it('?status=Waived -> penalty 2 present, resolution_method null, every row Waived', async () => {
    // Presence by id, not an exact list — vitest runs test files in
    // parallel against the same live DB, and the seed itself now carries
    // more than one Waived penalty (seed penalty 5), so the filter is
    // proven by "every row matches", not by pinning the full result set.
    const res = await agent.get('/api/penalties?status=Waived&pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.rows.every((p) => p.status === 'Waived')).toBe(true);
    const p2 = res.body.rows.find((p) => p.penalty_id === 2);
    expect(p2).toBeTruthy();
    expect(p2.resolution_method).toBeNull();
  });

  it('?status=Bogus -> 400', async () => {
    const res = await agent.get('/api/penalties?status=Bogus');
    expect(res.status).toBe(400);
  });

  it('?page=&pageSize= paginates and clamps; junk -> 400', async () => {
    const res = await agent.get('/api/penalties?status=all&page=1&pageSize=2');
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBeLessThanOrEqual(2);

    const clamped = await agent.get('/api/penalties?pageSize=99999');
    expect(clamped.body.pageSize).toBe(100);

    const junk = await agent.get('/api/penalties?pageSize=0');
    expect(junk.status).toBe(400);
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
      const listRes = await agent.get('/api/penalties?pageSize=100');
      expect(listRes.status).toBe(200);
      const row = listRes.body.rows.find((p) => p.penalty_id === penaltyId);
      expect(row).toBeTruthy();
      expect(row.penalty_amount).toBe('300.00');

      const resolveRes = await agent
        .post(`/api/penalties/${penaltyId}/resolve`)
        .send({ status: 'Resolved', resolution_method: 'Separate Payment', payment_method: 'Cash' });
      expect(resolveRes.status).toBe(200);
      expect(resolveRes.body.status).toBe('Resolved');
      expect(resolveRes.body.resolution_method).toBe('Separate Payment');
      expect(resolveRes.body.payment_method).toBe('Cash');

      const again = await agent
        .post(`/api/penalties/${penaltyId}/resolve`)
        .send({ status: 'Resolved', resolution_method: 'Separate Payment', payment_method: 'Cash' });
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

    // --- Waiving is Administrator-only and always carries a reason ---------
    // Collecting a penalty is routine staff work; waiving writes the charge
    // off, cannot be re-assessed, and had no actor recorded at all before
    // this. The gate lives in the service (not route middleware) because one
    // endpoint serves both outcomes.

    it('a Staff session cannot waive -> 403, and the row stays Pending', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await staffAgent
          .post(`/api/penalties/${id}/resolve`)
          .send({ status: 'Waived', waive_reason: 'trying it on' });
        expect(res.status).toBe(403);
        expect(res.body.error).toMatch(/administrator/i);

        const [[row]] = await pool.query('SELECT status, resolved_by FROM Late_Penalties WHERE penalty_id = ?', [id]);
        expect(row.status).toBe('Pending');
        expect(row.resolved_by).toBeNull();
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('a Staff session CAN still collect — the gate is on waiving only', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await staffAgent
          .post(`/api/penalties/${id}/resolve`)
          .send({ status: 'Resolved', resolution_method: 'Deposit Deduction' });
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('Resolved');
        // Attribution now covers both outcomes, not just waivers: staff 2 is jcruz.
        expect(res.body.resolved_by).toBe(2);
        expect(res.body.resolved_at).not.toBeNull();
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('an admin waiving without a reason -> 422, and the row stays Pending', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent.post(`/api/penalties/${id}/resolve`).send({ status: 'Waived' });
        expect(res.status).toBe(422);
        expect(res.body.error).toMatch(/waive_reason/);

        const [[row]] = await pool.query('SELECT status FROM Late_Penalties WHERE penalty_id = ?', [id]);
        expect(row.status).toBe('Pending');
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('an admin waiving with a reason -> 200, recording who wrote it off and why', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const reason = 'Typhoon closure — customer could not return on time.';
        const res = await agent.post(`/api/penalties/${id}/resolve`).send({ status: 'Waived', waive_reason: reason });
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('Waived');
        expect(res.body.waive_reason).toBe(reason);
        expect(res.body.resolved_by).toBe(1); // staff 1 is the seeded Administrator
        expect(res.body.resolved_by_name).toBe('Maria Santos');
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('a reason on a non-waiver -> 422 (it would contradict the DB CHECK)', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent
          .post(`/api/penalties/${id}/resolve`)
          .send({ status: 'Resolved', resolution_method: 'Deposit Deduction', waive_reason: 'nope' });
        expect(res.status).toBe(422);
        expect(res.body.error).toMatch(/waive_reason/);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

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
          // waive_reason supplied deliberately: without it this request is
          // rejected for the MISSING REASON instead, and the test stops
          // proving anything about resolution_method.
          .send({ status: 'Waived', waive_reason: 'goodwill', resolution_method: 'Deposit Deduction' });
        expect(res.status).toBe(422);
        expect(res.body.error).toMatch(/resolution_method/);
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

    it('Separate Payment without payment_method -> 422', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent
          .post(`/api/penalties/${id}/resolve`)
          .send({ status: 'Resolved', resolution_method: 'Separate Payment' });
        expect(res.status).toBe(422);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('Separate Payment + GCash without reference_no -> 400', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent
          .post(`/api/penalties/${id}/resolve`)
          .send({ status: 'Resolved', resolution_method: 'Separate Payment', payment_method: 'GCash' });
        expect(res.status).toBe(400);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('Separate Payment + GCash + reference_no -> 200, persisted and visible on a subsequent GET', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent.post(`/api/penalties/${id}/resolve`).send({
          status: 'Resolved',
          resolution_method: 'Separate Payment',
          payment_method: 'GCash',
          reference_no: 'GCASH-PEN-TEST',
        });
        expect(res.status).toBe(200);
        expect(res.body.payment_method).toBe('GCash');
        expect(res.body.reference_no).toBe('GCASH-PEN-TEST');

        const getRes = await agent.get(`/api/penalties/${id}`);
        expect(getRes.body.payment_method).toBe('GCash');
        expect(getRes.body.reference_no).toBe('GCASH-PEN-TEST');
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('Separate Payment + Cash -> 200 without a reference (optional field)', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent
          .post(`/api/penalties/${id}/resolve`)
          .send({ status: 'Resolved', resolution_method: 'Separate Payment', payment_method: 'Cash' });
        expect(res.status).toBe(200);
        expect(res.body.payment_method).toBe('Cash');
        expect(res.body.reference_no).toBeNull();
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('reference_no over 50 chars -> 400', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent.post(`/api/penalties/${id}/resolve`).send({
          status: 'Resolved',
          resolution_method: 'Separate Payment',
          payment_method: 'GCash',
          reference_no: 'X'.repeat(51),
        });
        expect(res.status).toBe(400);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('Deposit Deduction with a stray payment_method/reference_no -> 422', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent.post(`/api/penalties/${id}/resolve`).send({
          status: 'Resolved',
          resolution_method: 'Deposit Deduction',
          payment_method: 'Cash',
        });
        expect(res.status).toBe(422);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('Waived with a stray payment_method -> 422', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent
          .post(`/api/penalties/${id}/resolve`)
          // As above — a valid reason keeps payment_method the thing on trial.
          .send({ status: 'Waived', waive_reason: 'goodwill', payment_method: 'Cash' });
        expect(res.status).toBe(422);
        expect(res.body.error).toMatch(/payment_method/);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });

    it('Deposit Deduction resolves with payment_method/reference_no left NULL in the DB', async () => {
      const id = await insertPendingOnRentalSix();
      try {
        const res = await agent
          .post(`/api/penalties/${id}/resolve`)
          .send({ status: 'Resolved', resolution_method: 'Deposit Deduction' });
        expect(res.status).toBe(200);
        expect(res.body.payment_method).toBeNull();
        expect(res.body.reference_no).toBeNull();

        const [rows] = await pool.query('SELECT payment_method, reference_no FROM Late_Penalties WHERE penalty_id = ?', [id]);
        expect(rows[0].payment_method).toBeNull();
        expect(rows[0].reference_no).toBeNull();
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [id]);
      }
    });
  });

  it('seeded penalty 1 (already Resolved) -> 409, untouched', async () => {
    const before = await agent.get('/api/penalties/1');

    const res = await agent
      .post('/api/penalties/1/resolve')
      .send({ status: 'Resolved', resolution_method: 'Separate Payment', payment_method: 'Cash' });
    expect(res.status).toBe(409);

    const after = await agent.get('/api/penalties/1');
    expect(after.body).toEqual(before.body);
  });
});
