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
 * today + `offsetDays` as YYYY-MM-DD on the LOCAL calendar — checkout compares
 * it against MySQL's CURDATE(), a local-time function, so building this on the
 * UTC calendar runs a day behind for the 00:00-08:00 window in the Philippines
 * (UTC+8) and the rental is rejected as back-dated.
 */
function localIsoDate(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Restores seeded Deposit 8 (rental 8, Returned) to its exact seed row —
 * several tests below resolve it and must leave the pre-commit reseed
 * backstop unnecessary for the common case. Deposit 8 is the only seeded
 * deposit whose rental is closed out, so it is the only one a happy-path
 * resolve can run against.
 *
 * `collection_method` (seeded 'Cash') is deliberately never named here —
 * resolve() never touches it (ADR-0020), so it is never disturbed in the
 * first place. Only the refund pair, which resolve() DOES write, needs
 * resetting.
 */
async function restoreDeposit8() {
  await pool.query(
    `UPDATE Deposits
        SET status = 'Held', refund_amount = NULL, refund_method = NULL, refund_reference_no = NULL,
            resolved_at = NULL, uncovered_amount = NULL, uncovered_status = NULL, notes = NULL
      WHERE deposit_id = 8`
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

  it('401 without a session on /summary too', async () => {
    const res = await request(app).get('/api/deposits/summary');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/deposits/summary', () => {
  it('ships every enum status/method in enum order, counts as numbers, all three money fields as DECIMAL strings, and no uncovered figure anywhere', async () => {
    const res = await agent.get('/api/deposits/summary');
    expect(res.status).toBe(200);
    expect(res.body.by_status.map((row) => row.status)).toEqual(['Held', 'Full Refund', 'Partial Refund', 'Forfeited']);
    for (const row of res.body.by_status) {
      expect(typeof row.count).toBe('number');
      expect(typeof row.amount_total).toBe('string');
      expect(typeof row.refund_total).toBe('string');
      expect(typeof row.retained_total).toBe('string');
    }
    expect(res.body.by_collection_method.map((row) => row.method)).toEqual(['Cash', 'GCash']);
    for (const row of res.body.by_collection_method) {
      expect(typeof row.count).toBe('number');
    }

    // Balance-owed/settlement presentation was deliberately relocated off this
    // page onto the dashboard — the summary must never carry an uncovered/
    // balance-owed figure, however it might be spelled.
    expect(JSON.stringify(res.body)).not.toContain('uncovered');
  });

  it('the Forfeited card count equals the filtered list total it links to (one source of truth)', async () => {
    // Forfeited is the lowest-churn status across the parallel suites for a
    // back-to-back comparison — Held/Full Refund/Partial Refund all get
    // driven through deposit 8's resolve/restore cycle repeatedly within
    // this very file, but nothing here mutates a Forfeited row's status
    // away from Forfeited (only ever resolves *into* it and restores back
    // to Held afterwards), so the population is as stable as this suite gets.
    const summary = await agent.get('/api/deposits/summary');
    const forfeitedCard = summary.body.by_status.find((row) => row.status === 'Forfeited');

    const list = await agent.get('/api/deposits?status=Forfeited&pageSize=100');
    expect(list.status).toBe(200);
    expect(forfeitedCard.count).toBe(list.body.total);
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

  it('?status=all -> at least all seeded deposits', async () => {
    const res = await agent.get('/api/deposits?status=all&pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBeGreaterThanOrEqual(27);
  });

  it('?status=Forfeited -> deposit 6 present, every row Forfeited', async () => {
    // Presence by id, not an exact list — the seed now carries more than
    // one Forfeited deposit (deposit 22), so the filter is proven by
    // "every row matches", not by pinning the full result set.
    const res = await agent.get('/api/deposits?status=Forfeited&pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.rows.every((d) => d.status === 'Forfeited')).toBe(true);
    expect(res.body.rows.map((d) => d.deposit_id)).toContain(6);
  });

  it('?status=Bogus -> 400', async () => {
    const res = await agent.get('/api/deposits?status=Bogus');
    expect(res.status).toBe(400);
  });

  it('?uncovered=Outstanding -> only Outstanding-balance rows, seeded deposits 6 and 22 present', async () => {
    const res = await agent.get('/api/deposits?status=all&uncovered=Outstanding&pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.rows.every((d) => d.uncovered_status === 'Outstanding')).toBe(true);

    const ids = res.body.rows.map((d) => d.deposit_id);
    expect(ids).toContain(6);
    expect(ids).toContain(22);
  });

  it('?uncovered= alone suppresses the Held default, so the dashboard tile drills through to real rows', async () => {
    // uncovered_amount is only written when a deposit is resolved, so a Held
    // deposit's balance is NULL by construction. Letting status default to
    // 'Held' here would make this page structurally empty every time while the
    // dashboard's Outstanding tile counted rows right next to it.
    const res = await agent.get('/api/deposits?uncovered=Outstanding&pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.rows.every((d) => d.uncovered_status === 'Outstanding')).toBe(true);

    const ids = res.body.rows.map((d) => d.deposit_id);
    expect(ids).toContain(6);
    expect(ids).toContain(22);
  });

  it('an EXPLICIT ?status=Held&uncovered= is still honoured literally -> no rows', async () => {
    // Only the default is suppressed, never an explicit choice. Asserting an
    // empty list is safe here despite the parallel suites: no concurrent test
    // can manufacture a row, because a Held deposit with a non-NULL balance
    // cannot exist (resolve is what writes it, and that moves status off Held).
    const res = await agent.get('/api/deposits?status=Held&uncovered=Outstanding&pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.rows).toEqual([]);
  });

  it('?uncovered=Bogus -> 400', async () => {
    const res = await agent.get('/api/deposits?uncovered=Bogus');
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
  it('deposit 4 -> amount 6718.80, Partial Refund, refund 6268.80, rental 4 context; 404/400 cases', async () => {
    const res = await agent.get('/api/deposits/4');
    expect(res.status).toBe(200);
    expect(res.body.amount).toBe('6718.80');
    expect(res.body.status).toBe('Partial Refund');
    expect(res.body.refund_amount).toBe('6268.80');
    expect(res.body.rental_id).toBe(4);
    // rental_status stays the raw physical fact; settlement_state is the
    // derived money word the client badges (rental 4: resolved deposit, no
    // shortfall -> completed).
    expect(res.body.rental_status).toBe('Returned');
    expect(res.body.settlement_state).toBe('completed');

    const notFound = await agent.get('/api/deposits/999999');
    expect(notFound.status).toBe(404);

    const badId = await agent.get('/api/deposits/abc');
    expect(badId.status).toBe(400);
  });
});

describe('GET /api/deposits/:id/suggestion (A7 ground truth)', () => {
  it('deposit 4 -> penalty_due 450.00, damage 0, suggested 6268.80', async () => {
    const res = await agent.get('/api/deposits/4/suggestion');
    expect(res.status).toBe(200);
    expect(res.body.deposit_amount).toBe('6718.80');
    expect(res.body.penalty_due).toBe('450.00');
    expect(res.body.damage_charges).toBe('0.00');
    expect(res.body.suggested_refund).toBe('6268.80');
    expect(res.body.uncovered).toBe('0.00');
  });

  it('deposit 5 -> penalty_due 0, damage 500.00, suggested 696.00', async () => {
    const res = await agent.get('/api/deposits/5/suggestion');
    expect(res.status).toBe(200);
    expect(res.body.penalty_due).toBe('0.00');
    expect(res.body.damage_charges).toBe('500.00');
    expect(res.body.suggested_refund).toBe('696.00');
  });

  it('reports Damaged/Lost lines still to be priced, so the screen cannot offer a settlement that would be rejected', async () => {
    const clean = await agent.get('/api/deposits/8/suggestion');
    expect(clean.status).toBe(200);
    expect(clean.body.unassessed_lines).toEqual([]);

    await pool.query(`UPDATE Rental_Items SET return_condition = 'Lost' WHERE rental_item_id = 9`);
    try {
      const res = await agent.get('/api/deposits/8/suggestion');
      expect(res.status).toBe(200);
      expect(res.body.unassessed_lines).toEqual([
        { rental_item_id: 9, serial_number: 'NK-Z6M3-003', return_condition: 'Lost' },
      ]);
      // The trap this closes: charges still read 0.00, so the ledger alone
      // would make a Full Refund look perfectly reasonable.
      expect(res.body.damage_charges).toBe('0.00');
    } finally {
      await pool.query(`UPDATE Rental_Items SET return_condition = 'Good' WHERE rental_item_id = 9`);
    }
  });

  it('deposit 7 (waived penalty must not reduce refund) -> penalty_due 0.00, suggested 980.00', async () => {
    const res = await agent.get('/api/deposits/7/suggestion');
    expect(res.status).toBe(200);
    expect(res.body.penalty_due).toBe('0.00');
    expect(res.body.suggested_refund).toBe('980.00');
  });

  it('clamp case: a Pending penalty on rental 5 (20 days x 150 = 3000) clamps deposit 5 suggestion to 0, uncovered 2304', async () => {
    const [result] = await pool.query(
      `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate, status) VALUES (5, 20, 150.00, 'Pending')`
    );
    try {
      const res = await agent.get('/api/deposits/5/suggestion');
      expect(res.status).toBe(200);
      expect(res.body.penalty_due).toBe('3000.00');
      expect(res.body.damage_charges).toBe('500.00');
      expect(res.body.suggested_refund).toBe('0.00');
      expect(res.body.uncovered).toBe('2304.00');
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

  it('rental-state guard: deposit 2 (rental 2 Overdue) -> 409 — an absconded rental must be closed out first', async () => {
    const res = await agent.post('/api/deposits/2/resolve').send({ status: 'Forfeited' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/closed out/i);

    const [rows] = await pool.query('SELECT status FROM Deposits WHERE deposit_id = 2');
    expect(rows[0].status).toBe('Held');
  });

  describe('the penalty must be decided first (ADR-0018)', () => {
    // The hole this closes: getSuggestion deducts a Pending penalty, so
    // settling the deposit and waiving after would under-refund the customer
    // against a penalty that no longer exists — and resolution is terminal, so
    // there is no correction path. Rental 8 is clean, so each case brings its
    // own penalty and removes it in `finally`.
    it('a Pending penalty blocks resolution -> 422 naming the amount; row still Held', async () => {
      const [result] = await pool.query(
        `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate, status) VALUES (8, 2, 150.00, 'Pending')`
      );
      try {
        const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Forfeited' });
        expect(res.status).toBe(422);
        expect(res.body.error).toMatch(/300\.00/);
        expect(res.body.error).toMatch(/penalty/i);

        const [rows] = await pool.query('SELECT status FROM Deposits WHERE deposit_id = 8');
        expect(rows[0].status).toBe('Held');
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [result.insertId]);
      }
    });

    it('once the penalty is Waived the deposit resolves, and the waived penalty is not deducted', async () => {
      const [result] = await pool.query(
        `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate, status, resolved_by, resolved_at, waive_reason)
         VALUES (8, 2, 150.00, 'Waived', 1, NOW(), 'fixture: written off')`
      );
      try {
        // The whole point of the ordering: a waived penalty leaves the refund
        // whole. Full Refund is only available because nothing is claimable.
        const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Full Refund', refund_method: 'Cash' });
        expect(res.status).toBe(200);
        expect(res.body.refund_amount).toBe(res.body.amount);
        expect(res.body.uncovered_amount).toBeNull();
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [result.insertId]);
        await restoreDeposit8();
      }
    });

    it('a penalty Resolved by Separate Payment also unblocks, and is not deducted either', async () => {
      const [result] = await pool.query(
        `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate, status, resolution_method, resolved_by, resolved_at)
         VALUES (8, 2, 150.00, 'Resolved', 'Separate Payment', 2, NOW())`
      );
      try {
        const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Full Refund', refund_method: 'Cash' });
        expect(res.status).toBe(200);
        expect(res.body.refund_amount).toBe(res.body.amount);
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [result.insertId]);
        await restoreDeposit8();
      }
    });

    it('a rental with no penalty at all is unaffected', async () => {
      // restore in `finally`, not after the expect: a bare restore is skipped
      // when the assertion throws, leaving deposit 8 Forfeited and cascading
      // every later deposit-8 case into a 409 that buries the real failure.
      try {
        const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Forfeited' });
        expect(res.status).toBe(200);
      } finally {
        await restoreDeposit8();
      }
    });
  });

  it('deposit 8 (rental 8 Returned): Forfeited -> 200, refund 0.00, resolved_at set; re-resolve -> 409', async () => {
    const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Forfeited' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('Forfeited');
    expect(res.body.refund_amount).toBe('0.00');
    expect(res.body.resolved_at).toBeTruthy();

    const again = await agent.post('/api/deposits/8/resolve').send({ status: 'Forfeited' });
    expect(again.status).toBe(409);

    await restoreDeposit8();
  });

  describe('validation', () => {
    it("status:'Held' -> 400 (not a resolve target)", async () => {
      const res = await agent.post('/api/deposits/1/resolve').send({ status: 'Held' });
      expect(res.status).toBe(400);
    });

    it('Partial with refund_amount 0 -> 422', async () => {
      const res = await agent.post('/api/deposits/1/resolve').send({ status: 'Partial Refund', refund_amount: 0, refund_method: 'Cash' });
      expect(res.status).toBe(422);
    });

    it('Partial with refund_amount equal to amount -> 422', async () => {
      const res = await agent
        .post('/api/deposits/1/resolve')
        .send({ status: 'Partial Refund', refund_amount: 15000.0, refund_method: 'Cash' });
      expect(res.status).toBe(422);
    });

    it('Partial with refund_amount missing -> 422', async () => {
      const res = await agent.post('/api/deposits/1/resolve').send({ status: 'Partial Refund', refund_method: 'Cash' });
      expect(res.status).toBe(422);
    });

    it('Full Refund with a contradicting refund_amount -> 422', async () => {
      const res = await agent
        .post('/api/deposits/1/resolve')
        .send({ status: 'Full Refund', refund_amount: 1.0, refund_method: 'Cash' });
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
        .send({ status: 'Full Refund', refund_method: 'Bitcoin' });
      expect([400, 422]).toContain(res.status);
    });
  });

  describe('refund_method / refund_reference_no split (ADR-0020)', () => {
    it('Full Refund + GCash refund_method but no refund_reference_no -> rejected, deposit still Held', async () => {
      const res = await agent
        .post('/api/deposits/8/resolve')
        .send({ status: 'Full Refund', refund_method: 'GCash' });
      expect(res.status).toBe(400);

      const [rows] = await pool.query('SELECT status FROM Deposits WHERE deposit_id = 8');
      expect(rows[0].status).toBe('Held');
    });

    it('Full Refund + GCash refund_method + refund_reference_no -> persists both fields', async () => {
      const res = await agent
        .post('/api/deposits/8/resolve')
        .send({ status: 'Full Refund', refund_method: 'GCash', refund_reference_no: 'GCASH-REFUND-TEST-1' });
      expect(res.status).toBe(200);
      expect(res.body.refund_method).toBe('GCash');
      expect(res.body.refund_reference_no).toBe('GCASH-REFUND-TEST-1');

      const getRes = await agent.get('/api/deposits/8');
      expect(getRes.body.refund_method).toBe('GCash');
      expect(getRes.body.refund_reference_no).toBe('GCASH-REFUND-TEST-1');

      await restoreDeposit8();
    });

    it('Full Refund + Cash refund_method without a reference -> 200, refund_reference_no stays null (optional)', async () => {
      const res = await agent
        .post('/api/deposits/8/resolve')
        .send({ status: 'Full Refund', refund_method: 'Cash' });
      expect(res.status).toBe(200);
      expect(res.body.refund_method).toBe('Cash');
      expect(res.body.refund_reference_no).toBeNull();

      await restoreDeposit8();
    });

    it('Forfeited with a stray refund_method -> 422, deposit still Held', async () => {
      const res = await agent
        .post('/api/deposits/8/resolve')
        .send({ status: 'Forfeited', refund_method: 'Cash' });
      expect(res.status).toBe(422);
      expect(res.body.error).toMatch(/must not be supplied/i);

      const [rows] = await pool.query('SELECT status FROM Deposits WHERE deposit_id = 8');
      expect(rows[0].status).toBe('Held');
    });

    it('Forfeited with a stray refund_reference_no -> 422, deposit still Held', async () => {
      const res = await agent
        .post('/api/deposits/8/resolve')
        .send({ status: 'Forfeited', refund_reference_no: 'GCASH-STRAY-1' });
      expect(res.status).toBe(422);
      expect(res.body.error).toMatch(/must not be supplied/i);

      const [rows] = await pool.query('SELECT status FROM Deposits WHERE deposit_id = 8');
      expect(rows[0].status).toBe('Held');
    });

    it('Forfeited with neither field -> 200, both stay null', async () => {
      const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Forfeited' });
      expect(res.status).toBe(200);
      expect(res.body.refund_method).toBeNull();
      expect(res.body.refund_reference_no).toBeNull();

      await restoreDeposit8();
    });

    it('regression: resolving a deposit leaves collection_method and reference_no byte-identical to what checkout wrote', async () => {
      // Deposit 10 (rental 10) is seeded Held with collection_method GCash and
      // reference_no GCASH-2026-000010, but its rental (10) is still Active —
      // not resolvable. Use deposit 8 instead (rental 8, Returned), whose seed
      // collection side is collection_method 'Cash' / reference_no NULL. Assert
      // before, resolve with a DIFFERENT refund method/reference, then assert
      // the collection side never moved.
      const before = await pool.query(
        'SELECT collection_method, reference_no FROM Deposits WHERE deposit_id = 8'
      );
      const beforeRow = before[0][0];
      expect(beforeRow.collection_method).toBe('Cash');
      expect(beforeRow.reference_no).toBeNull();

      const res = await agent
        .post('/api/deposits/8/resolve')
        .send({ status: 'Full Refund', refund_method: 'GCash', refund_reference_no: 'GCASH-REFUND-INVARIANT-1' });
      expect(res.status).toBe(200);

      const after = await pool.query(
        'SELECT collection_method, reference_no FROM Deposits WHERE deposit_id = 8'
      );
      const afterRow = after[0][0];
      expect(afterRow.collection_method).toBe(beforeRow.collection_method);
      expect(afterRow.reference_no).toBe(beforeRow.reference_no);
      // And the refund side really did take the different value sent.
      expect(res.body.refund_method).toBe('GCash');
      expect(res.body.refund_reference_no).toBe('GCASH-REFUND-INVARIANT-1');

      await restoreDeposit8();
    });

    it('full checkout -> resolve round trip: collection pair from checkout survives, refund pair is independent', async () => {
      const [{ insertId: unitId }] = await pool.query(
        `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, replacement_cost, acquired_date)
         VALUES (5, ?, 'Round Trip Unit', 'Test Brand', 100.00, 5000.00, '2026-01-01')`,
        [`DEP-ROUNDTRIP-${Date.now()}`]
      );
      const checkout = await agent.post('/api/rentals').send({
        customer_id: 1,
        items: [{ inventory_id: unitId }],
        expected_return_date: localIsoDate(2),
        deposit_method: 'GCash',
        reference_no: 'GCASH-ROUNDTRIP-001',
      });
      expect(checkout.status).toBe(201);
      const rentalId = checkout.body.rental_id;
      const [depRows] = await pool.query('SELECT deposit_id FROM Deposits WHERE rental_id = ?', [rentalId]);
      const depositId = depRows[0].deposit_id;

      const getBeforeResolve = await agent.get(`/api/deposits/${depositId}`);
      expect(getBeforeResolve.body.collection_method).toBe('GCash');
      expect(getBeforeResolve.body.reference_no).toBe('GCASH-ROUNDTRIP-001');
      expect(getBeforeResolve.body.refund_method).toBeNull();

      try {
        await agent
          .post(`/api/rentals/${rentalId}/return`)
          .send({ items: [{ rental_item_id: (
            await pool.query('SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?', [rentalId])
          )[0][0].rental_item_id, return_condition: 'Good' }] });

        const resolveRes = await agent
          .post(`/api/deposits/${depositId}/resolve`)
          .send({ status: 'Full Refund', refund_method: 'Cash' });
        expect(resolveRes.status).toBe(200);
        expect(resolveRes.body.refund_method).toBe('Cash');
        expect(resolveRes.body.refund_reference_no).toBeNull();
        // The collection pair from checkout must survive resolution untouched.
        expect(resolveRes.body.collection_method).toBe('GCash');
        expect(resolveRes.body.reference_no).toBe('GCASH-ROUNDTRIP-001');
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE rental_id = ?', [rentalId]);
        await pool.query('DELETE FROM Deposits WHERE rental_id = ?', [rentalId]);
        await pool.query('DELETE FROM Rentals WHERE rental_id = ?', [rentalId]);
        await pool.query('DELETE FROM Inventory WHERE inventory_id = ?', [unitId]);
      }
    });
  });

  describe('charges must be honoured', () => {
    // Deposit 8's rental is clean, so a charge has to be introduced to test
    // the rules that fire against one. Each case adds its own row and removes
    // it in `finally` — never asserting on global counts, since vitest runs
    // test files in parallel against this one live DB.
    //
    // These penalties are inserted already Resolved via Deposit Deduction, not
    // Pending: resolution is gated on the penalty being decided (ADR-0018), so
    // a Pending one would be refused before any of the rules below could fire.
    // getSuggestion's join counts both states identically, so every figure
    // asserted here is unchanged — these cases are about charges being
    // honoured, not about the gate, which has its own tests above.
    it('Full Refund while charges stand -> 422, naming both figures; row still Held', async () => {
      const [result] = await pool.query(
        `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate, status, resolution_method, resolved_by, resolved_at)
         VALUES (8, 3, 150.00, 'Resolved', 'Deposit Deduction', 2, NOW())`
      );
      try {
        const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Full Refund', refund_method: 'Cash' });
        expect(res.status).toBe(422);
        expect(res.body.error).toMatch(/450\.00/);

        const [rows] = await pool.query('SELECT status FROM Deposits WHERE deposit_id = 8');
        expect(rows[0].status).toBe('Held');
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [result.insertId]);
      }
    });

    it('Forfeited against charges beyond the deposit -> shortfall snapshotted Outstanding', async () => {
      // 200 x 100 = 20,000 penalty against an 18,190 deposit (unit 3, ADR-0013
      // derived) pushes the charge past it: 20,000 owed - 18,190 kept = 1,810
      // uncovered.
      const [result] = await pool.query(
        `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate, status, resolution_method, resolved_by, resolved_at)
         VALUES (8, 200, 100.00, 'Resolved', 'Deposit Deduction', 2, NOW())`
      );
      try {
        const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Forfeited' });
        expect(res.status).toBe(200);
        expect(res.body.refund_amount).toBe('0.00');
        expect(res.body.uncovered_amount).toBe('1810.00');
        expect(res.body.uncovered_status).toBe('Outstanding');
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [result.insertId]);
        await restoreDeposit8();
      }
    });

    it('a goodwill Partial refund against charges raises the shortfall, it does not hide it', async () => {
      // 20,000 owed; staff hand back 1,000 anyway, so only 17,190 of the
      // 18,190 deposit is applied and the customer owes 2,810 — not the 1,810
      // the suggestion assumed. The stored figure must follow the real refund.
      const [result] = await pool.query(
        `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate, status, resolution_method, resolved_by, resolved_at)
         VALUES (8, 200, 100.00, 'Resolved', 'Deposit Deduction', 2, NOW())`
      );
      try {
        const res = await agent
          .post('/api/deposits/8/resolve')
          .send({ status: 'Partial Refund', refund_amount: 1000.0, refund_method: 'Cash' });
        expect(res.status).toBe(200);
        expect(res.body.uncovered_amount).toBe('2810.00');
      } finally {
        await pool.query('DELETE FROM Late_Penalties WHERE penalty_id = ?', [result.insertId]);
        await restoreDeposit8();
      }
    });

    it('an assessment racing a resolution cannot slip a charge past the shortfall snapshot', async () => {
      // Regression: both calls used to succeed and the charge landed after the
      // snapshot was computed, so a rental with 50,000.00 of recorded damage
      // resolved with uncovered_amount NULL — the money owed simply vanished.
      // Whichever order the lock grants, the outcome must be coherent: either
      // the assessment is refused (deposit resolved first), or it is counted
      // (assessment first). Never "charged, but nobody owes it".
      const [{ insertId: unitId }] = await pool.query(
        `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, replacement_cost, acquired_date)
         VALUES (5, ?, 'Race Test Unit', 'Test Brand', 100.00, 50000.00, '2026-01-01')`,
        [`DEP-RACE-${Date.now()}`]
      );
      const checkout = await agent.post('/api/rentals').send({
        customer_id: 1,
        items: [{ inventory_id: unitId }],
        expected_return_date: localIsoDate(2),
        deposit_method: 'Cash',
      });
      expect(checkout.status).toBe(201);
      const rentalId = checkout.body.rental_id;
      const [lineRows] = await pool.query('SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?', [rentalId]);
      const rentalItemId = lineRows[0].rental_item_id;
      await agent
        .post(`/api/rentals/${rentalId}/return`)
        .send({ items: [{ rental_item_id: rentalItemId, return_condition: 'Damaged' }] });
      const [depRows] = await pool.query('SELECT deposit_id FROM Deposits WHERE rental_id = ?', [rentalId]);
      const depositId = depRows[0].deposit_id;

      try {
        // Total Loss on this unit computes to its full 50,000.00
        // replacement_cost (100% tier) — no charge_to_customer to send; a
        // priced unit now computes it server-side and rejects the field.
        const [damageRes, resolveRes] = await Promise.all([
          agent.post('/api/damage').send({
            rental_item_id: rentalItemId,
            severity: 'Total Loss',
            description: 'Charge racing the settlement',
          }),
          agent.post(`/api/deposits/${depositId}/resolve`).send({ status: 'Forfeited' }),
        ]);

        const [rows] = await pool.query(
          `SELECT d.status, d.uncovered_amount,
                  COALESCE((SELECT SUM(da.charge_to_customer)
                              FROM Damage_Assessments da
                              JOIN Rental_Items ri ON ri.rental_item_id = da.rental_item_id
                             WHERE ri.rental_id = d.rental_id), 0) AS charges
             FROM Deposits d WHERE d.deposit_id = ?`,
          [depositId]
        );
        const { uncovered_amount: uncovered, charges } = rows[0];

        expect(resolveRes.status).toBe(200);
        if (damageRes.status === 201) {
          // The assessment won the lock, so its charge had to be counted:
          // 50,000 owed - 10,000 kept back (category 5's 20% deposit rate on
          // the 50,000.00 replacement_cost, ADR-0013) = 40,000 still owed.
          expect(Number(charges)).toBe(50000);
          expect(uncovered).toBe('40000.00');
        } else {
          // The resolution won, so the assessment must have been refused —
          // never accepted and then ignored.
          expect(damageRes.status).toBe(409);
          expect(Number(charges)).toBe(0);
          expect(uncovered).toBeNull();
        }
      } finally {
        await pool.query(
          'DELETE FROM Damage_Assessments WHERE rental_item_id IN (SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?)',
          [rentalId]
        );
        await pool.query('DELETE FROM Late_Penalties WHERE rental_id = ?', [rentalId]);
        await pool.query('DELETE FROM Deposits WHERE rental_id = ?', [rentalId]);
        await pool.query('DELETE FROM Rentals WHERE rental_id = ?', [rentalId]);
        await pool.query('DELETE FROM Inventory WHERE inventory_id = ?', [unitId]);
      }
    });

    it('a Lost line with no assessment blocks settlement -> 422 naming the serial', async () => {
      // Rental 8's line came back Good; make it Lost with no assessment to
      // stand in for a loss nobody priced.
      await pool.query(`UPDATE Rental_Items SET return_condition = 'Lost' WHERE rental_item_id = 9`);
      try {
        const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Forfeited' });
        expect(res.status).toBe(422);
        expect(res.body.error).toMatch(/NK-Z6M3-003/);

        const [rows] = await pool.query('SELECT status FROM Deposits WHERE deposit_id = 8');
        expect(rows[0].status).toBe('Held');
      } finally {
        await pool.query(`UPDATE Rental_Items SET return_condition = 'Good' WHERE rental_item_id = 9`);
      }
    });

    it('a Damaged line with no assessment blocks settlement -> 422 naming the serial and condition', async () => {
      // Widened gate (was Lost-only): a Damaged line with no assessment must
      // block settlement exactly like a Lost line does — once the deposit
      // resolves, damage.service.js refuses any further assessment on this
      // rental, so an unpriced Damaged line let through here could never be
      // charged for.
      await pool.query(`UPDATE Rental_Items SET return_condition = 'Damaged' WHERE rental_item_id = 9`);
      try {
        const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Forfeited' });
        expect(res.status).toBe(422);
        expect(res.body.error).toMatch(/NK-Z6M3-003 \(Damaged\)/);

        const [rows] = await pool.query('SELECT status FROM Deposits WHERE deposit_id = 8');
        expect(rows[0].status).toBe('Held');
      } finally {
        await pool.query(`UPDATE Rental_Items SET return_condition = 'Good' WHERE rental_item_id = 9`);
      }
    });

    it('a rental whose Damaged+Lost lines all carry assessments resolves fine', async () => {
      // Rental 8's line, made Damaged and then actually assessed, must no
      // longer block settlement — the gate only bites while a chargeable
      // line has NO assessment on file.
      await pool.query(`UPDATE Rental_Items SET return_condition = 'Damaged' WHERE rental_item_id = 9`);
      let assessmentId;
      try {
        // No charge_to_customer here — the unit (NK-Z6M3-003) is priced
        // (replacement_cost 125000.00), so the charge is computed
        // automatically (Minor -> 12500.00); this test only cares that the
        // gate clears once an assessment exists, not the amount.
        const assess = await agent.post('/api/damage').send({
          rental_item_id: 9,
          severity: 'Minor',
          description: 'Priced before settlement so the gate clears',
        });
        expect(assess.status).toBe(201);
        assessmentId = assess.body.assessment_id;

        const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Partial Refund', refund_amount: 12000.0, refund_method: 'Cash' });
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('Partial Refund');
      } finally {
        if (assessmentId) {
          await pool.query('DELETE FROM Damage_Assessments WHERE assessment_id = ?', [assessmentId]);
        }
        await pool.query(`UPDATE Rental_Items SET return_condition = 'Good' WHERE rental_item_id = 9`);
        await restoreDeposit8();
      }
    });
  });

  describe('POST /api/deposits/:id/settle-balance', () => {
    it('401 without a session', async () => {
      const res = await request(app).post('/api/deposits/6/settle-balance').send({ uncovered_status: 'Paid' });
      expect(res.status).toBe(401);
    });

    it('deposit 6 (8760.00 Outstanding): Paid -> 200; re-settle -> 409; amount never moves', async () => {
      const res = await agent
        .post('/api/deposits/6/settle-balance')
        .send({ uncovered_status: 'Paid', balance_method: 'Cash' });
      expect(res.status).toBe(200);
      expect(res.body.uncovered_status).toBe('Paid');
      // What was owed at settlement is a financial record — settling it says
      // where it stands, never rewrites the figure (ADR-0007).
      expect(res.body.uncovered_amount).toBe('8760.00');
      expect(res.body.balance_method).toBe('Cash');

      const again = await agent.post('/api/deposits/6/settle-balance').send({ uncovered_status: 'Written Off' });
      expect(again.status).toBe(409);

      await pool.query(
        `UPDATE Deposits SET uncovered_status = 'Outstanding', balance_method = NULL, balance_reference_no = NULL WHERE deposit_id = 6`
      );
    });

    it("'Outstanding' is not a settle target -> 400", async () => {
      const res = await agent.post('/api/deposits/6/settle-balance').send({ uncovered_status: 'Outstanding' });
      expect(res.status).toBe(400);
    });

    it('a deposit with no shortfall -> 422', async () => {
      const res = await agent.post('/api/deposits/3/settle-balance').send({ uncovered_status: 'Paid', balance_method: 'Cash' });
      expect(res.status).toBe(422);
    });

    it('unknown deposit -> 404', async () => {
      const res = await agent
        .post('/api/deposits/999999/settle-balance')
        .send({ uncovered_status: 'Paid', balance_method: 'Cash' });
      expect(res.status).toBe(404);
    });

    it('Paid without balance_method -> 422', async () => {
      const res = await agent.post('/api/deposits/6/settle-balance').send({ uncovered_status: 'Paid' });
      expect(res.status).toBe(422);
    });

    it('Paid + GCash without balance_reference_no -> 400', async () => {
      const res = await agent
        .post('/api/deposits/6/settle-balance')
        .send({ uncovered_status: 'Paid', balance_method: 'GCash' });
      expect(res.status).toBe(400);
    });

    it('Paid + GCash + balance_reference_no -> 200, persisted and visible on a subsequent GET', async () => {
      const res = await agent
        .post('/api/deposits/6/settle-balance')
        .send({ uncovered_status: 'Paid', balance_method: 'GCash', balance_reference_no: 'GCASH-BAL-0006' });
      expect(res.status).toBe(200);
      expect(res.body.balance_method).toBe('GCash');
      expect(res.body.balance_reference_no).toBe('GCASH-BAL-0006');

      const getRes = await agent.get('/api/deposits/6');
      expect(getRes.body.balance_method).toBe('GCash');
      expect(getRes.body.balance_reference_no).toBe('GCASH-BAL-0006');

      await pool.query(
        `UPDATE Deposits SET uncovered_status = 'Outstanding', balance_method = NULL, balance_reference_no = NULL WHERE deposit_id = 6`
      );
    });

    it('Paid + Cash -> 200 without a reference (optional field)', async () => {
      const res = await agent
        .post('/api/deposits/6/settle-balance')
        .send({ uncovered_status: 'Paid', balance_method: 'Cash' });
      expect(res.status).toBe(200);
      expect(res.body.balance_method).toBe('Cash');
      expect(res.body.balance_reference_no).toBeNull();

      await pool.query(
        `UPDATE Deposits SET uncovered_status = 'Outstanding', balance_method = NULL, balance_reference_no = NULL WHERE deposit_id = 6`
      );
    });

    it('balance_reference_no over 50 chars -> 400', async () => {
      const res = await agent
        .post('/api/deposits/6/settle-balance')
        .send({ uncovered_status: 'Paid', balance_method: 'GCash', balance_reference_no: 'X'.repeat(51) });
      expect(res.status).toBe(400);
    });

    it('Written Off with a stray balance_method/balance_reference_no -> 422', async () => {
      const res = await agent
        .post('/api/deposits/6/settle-balance')
        .send({ uncovered_status: 'Written Off', balance_method: 'Cash' });
      expect(res.status).toBe(422);

      const [rows] = await pool.query('SELECT uncovered_status FROM Deposits WHERE deposit_id = 6');
      expect(rows[0].uncovered_status).toBe('Outstanding');
    });
  });

  it('happy Partial path on deposit 8: mid refund + method + notes -> response matches; restored after', async () => {
    const res = await agent.post('/api/deposits/8/resolve').send({
      status: 'Partial Refund',
      refund_amount: 10000.0,
      refund_method: 'Cash',
      notes: 'Partial refund test',
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('Partial Refund');
    expect(res.body.refund_amount).toBe('10000.00');
    expect(res.body.refund_method).toBe('Cash');
    expect(res.body.notes).toBe('Partial refund test');
    expect(res.body.resolved_at).toBeTruthy();

    await restoreDeposit8();
  });

  it('a clean settlement records no shortfall — uncovered_amount and uncovered_status stay NULL together', async () => {
    const res = await agent.post('/api/deposits/8/resolve').send({ status: 'Full Refund', refund_method: 'Cash' });
    expect(res.status).toBe(200);
    // Regression guard for chk_deposit_uncovered: the shortfall SQL floors at
    // 0, and a stored 0.00 would violate the CHECK and 500 this — the commonest
    // path of all. NULL is the only legal way to say "nothing owed".
    expect(res.body.uncovered_amount).toBeNull();
    expect(res.body.uncovered_status).toBeNull();

    await restoreDeposit8();
  });
});

// ---------------------------------------------------------------------------
// ADR-0013 rounding probe (isolated, self-cleaning): proves deposits.create()'s
// SQL sums PER-UNIT ROUND()s (Σ ROUND(x_i)) rather than rounding the summed
// total (ROUND(Σ x_i)).
//
// Verified live against this DB before picking the numbers: `SELECT
// ROUND(0.125, 2)` returns 0.13 here (MySQL DECIMAL ROUND is round-half-away-
// from-zero), so a 12.50% deposit rate on a 1.00 replacement_cost gives a
// per-unit raw deposit of 0.125:
//   Σ ROUND(x_i)  = ROUND(0.125,2) + ROUND(0.125,2) = 0.13 + 0.13 = 0.26
//   ROUND(Σ x_i)  = ROUND(0.125 + 0.125, 2)          = ROUND(0.25,2) = 0.25
// The two formulas disagree on this input, so a real two-unit checkout that
// lands on 0.26 (not 0.25) can only be explained by per-unit rounding.
//
// Fully isolated: makes its own throwaway Equipment_Categories row and two
// Inventory rows, checks them out together, then deletes every row it
// created (deposit/rental_items/rental/inventory/category) in `finally`.
// Never touches the seeded ids (Inventory 1-40, Deposits 1-30).
describe('deposits.create() fractional rounding (ADR-0013 probe)', () => {
  it('two units at 12.50% deposit rate x replacement_cost 1.00 sum to 0.26, not 0.25', async () => {
    const [catResult] = await pool.query(
      `INSERT INTO Equipment_Categories (name, description, default_daily_rate, deposit_percentage)
       VALUES ('Rounding Probe Category', 'Temporary fixture, deleted at test end', 100.00, 12.50)`
    );
    const categoryId = catResult.insertId;

    const unitIds = [];
    for (let i = 0; i < 2; i++) {
      const [unitResult] = await pool.query(
        `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, replacement_cost, acquired_date)
         VALUES (?, ?, 'Rounding Probe Unit', 'Test Brand', 10.00, 1.00, '2026-01-01')`,
        [categoryId, `ROUND-PROBE-${i}-${Date.now()}`]
      );
      unitIds.push(unitResult.insertId);
    }

    let rentalId;
    try {
      const checkout = await agent.post('/api/rentals').send({
        customer_id: 1,
        items: unitIds.map((inventory_id) => ({ inventory_id })),
        expected_return_date: localIsoDate(2),
        deposit_method: 'Cash',
      });
      expect(checkout.status).toBe(201);
      rentalId = checkout.body.rental_id;
      // The whole point of the probe: 0.26, never the rounded-sum 0.25.
      expect(checkout.body.deposit_amount).toBe('0.26');

      const [depRows] = await pool.query('SELECT amount FROM Deposits WHERE rental_id = ?', [rentalId]);
      expect(depRows[0].amount).toBe('0.26');
    } finally {
      if (rentalId) {
        await pool.query('DELETE FROM Late_Penalties WHERE rental_id = ?', [rentalId]);
        await pool.query('DELETE FROM Deposits WHERE rental_id = ?', [rentalId]);
        await pool.query('DELETE FROM Rental_Items WHERE rental_id = ?', [rentalId]);
        await pool.query('DELETE FROM Rentals WHERE rental_id = ?', [rentalId]);
      }
      await pool.query('DELETE FROM Inventory WHERE inventory_id IN (?)', [unitIds]);
      await pool.query('DELETE FROM Equipment_Categories WHERE category_id = ?', [categoryId]);
    }
  });
});
