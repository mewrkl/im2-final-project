import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

let agent;

// Dedicated Available units, inserted directly (not via the seed) so this
// file never touches the units rentals.test.js checks out — vitest runs
// test files in parallel against the same live DB, so sharing a seeded
// Available unit with another file's checkout tests would race.
const UNIT_IDS = {};

beforeAll(async () => {
  agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  expect(res.status).toBe(200);

  const names = [
    'create',
    'progress',
    'overlapA',
    'overlapB',
    'invalidCreate',
    'noCost',
    'estimate',
    'pipeline',
    'illegal',
    'cancel',
    'mixedTerminal',
    'events',
    'eventsWalk',
    'eventsReject',
    'eventsCascade',
  ];
  for (const name of names) {
    const [result] = await pool.query(
      `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, acquired_date)
       VALUES (5, ?, 'Maintenance Test Unit', 'Test Brand', 100.00, '2026-01-01')`,
      [`MAINT-TEST-${name}-${Date.now()}`]
    );
    UNIT_IDS[name] = result.insertId;
  }
});

afterAll(async () => {
  await pool.query('DELETE FROM Maintenance_Logs WHERE inventory_id IN (?)', [Object.values(UNIT_IDS)]);
  await pool.query('DELETE FROM Inventory WHERE inventory_id IN (?)', [Object.values(UNIT_IDS)]);
  await sessionStore.close();
  await pool.end();
});

async function deleteLog(id) {
  if (!id) return;
  await pool.query('DELETE FROM Maintenance_Logs WHERE maintenance_id = ?', [id]);
}

async function unitAvailability(inventoryId) {
  const [rows] = await pool.query('SELECT availability FROM Inventory WHERE inventory_id = ?', [inventoryId]);
  return rows[0]?.availability;
}

describe('maintenance endpoints require auth', () => {
  it('401 without a session on all five endpoint shapes', async () => {
    const noSession = request(app);
    const results = await Promise.all([
      noSession.get('/api/maintenance'),
      noSession.get('/api/maintenance/summary'),
      noSession.get('/api/maintenance/1'),
      noSession.post('/api/maintenance').send({ inventory_id: 1, maintenance_type: 'Preventive' }),
      noSession.patch('/api/maintenance/1/status').send({ status: 'Completed' }),
    ]);
    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });
});

describe('GET /api/maintenance/summary', () => {
  it('ships every enum status in enum order, counts as numbers, money as DECIMAL strings', async () => {
    const res = await agent.get('/api/maintenance/summary');
    expect(res.status).toBe(200);
    expect(res.body.by_status.map((row) => row.status)).toEqual([
      'Scheduled',
      'Diagnosing',
      'Awaiting Parts',
      'In Progress',
      'Testing',
      'Completed',
      'Cancelled',
    ]);
    for (const row of res.body.by_status) {
      expect(typeof row.count).toBe('number');
      expect(typeof row.estimated_total).toBe('string');
      expect(typeof row.actual_total).toBe('string');
    }
  });

  it('each card count equals the filtered list total it links to (one source of truth)', async () => {
    // Completed is the lowest-churn status across the parallel suites —
    // damage.test.js spawns extra logs as 'Scheduled' (cleaned up only in
    // its own afterAll), and this file's own Scheduled/In Progress/
    // Completed churn is all self-cleaning per-test, so by the time this
    // describe block runs (after every other test in this file) only
    // 'Completed' is free of any other file's in-flight writes.
    const summary = await agent.get('/api/maintenance/summary');
    const completedCard = summary.body.by_status.find((row) => row.status === 'Completed');

    const list = await agent.get('/api/maintenance?status=Completed&pageSize=100');
    expect(list.status).toBe(200);
    expect(completedCard.count).toBe(list.body.total);

    // And the sum matches the rows the table actually shows. actual_cost, not
    // estimated: the Completed card reports spend, and every Completed row is
    // guaranteed to carry one (chk_maint_actual_on_complete).
    const rowSum = list.body.rows.reduce((sum, row) => sum + Number(row.actual_cost), 0);
    expect(Number(completedCard.actual_total)).toBeCloseTo(rowSum, 2);
  });
});

describe('POST /api/maintenance', () => {
  it('Available unit -> 201, log Scheduled, unit flips to Under Maintenance', async () => {
    const id = UNIT_IDS.create;
    const res = await agent.post('/api/maintenance').send({ inventory_id: id, maintenance_type: 'Preventive' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('Scheduled');
    expect(res.body.started_at).toBeFalsy();
    expect(await unitAvailability(id)).toBe('Under Maintenance');

    await deleteLog(res.body.maintenance_id);
    await pool.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', ['Available', id]);
  });

  it('Rented Out unit -> 409, no row written (unit is out with a customer)', async () => {
    // Seeded Rented Out unit (rental 1). Scoped to unit 1's own rows, not a
    // global table count — vitest runs test files in parallel against the
    // same live DB, and another file's fixtures can add Maintenance_Logs
    // rows for other units at any moment (see
    // docs/notes/parallel-tests-no-global-assertions.md).
    const [before] = await pool.query('SELECT COUNT(*) AS n FROM Maintenance_Logs WHERE inventory_id = 1');
    const res = await agent.post('/api/maintenance').send({ inventory_id: 1, maintenance_type: 'Corrective' });
    expect(res.status).toBe(409);
    const [after] = await pool.query('SELECT COUNT(*) AS n FROM Maintenance_Logs WHERE inventory_id = 1');
    expect(after[0].n).toBe(before[0].n);
    expect(await unitAvailability(1)).toBe('Rented Out');
  });

  it('Retired unit -> 409', async () => {
    // Seeded Retired unit.
    const res = await agent.post('/api/maintenance').send({ inventory_id: 13, maintenance_type: 'Corrective' });
    expect(res.status).toBe(409);
    expect(await unitAvailability(13)).toBe('Retired');
  });

  it("status: 'Completed' at creation -> 422", async () => {
    const id = UNIT_IDS.invalidCreate;
    const res = await agent
      .post('/api/maintenance')
      .send({ inventory_id: id, maintenance_type: 'Cleaning', status: 'Completed' });
    expect(res.status).toBe(422);
    expect(await unitAvailability(id)).toBe('Available');
  });

  it('Under Maintenance unit -> 201 (frees manually-flagged units; flip is a no-op)', async () => {
    // Unit 9 is seeded Under Maintenance with an open log (2, In Progress).
    const res = await agent.post('/api/maintenance').send({ inventory_id: 9, maintenance_type: 'Cleaning' });
    expect(res.status).toBe(201);
    expect(await unitAvailability(9)).toBe('Under Maintenance');

    await deleteLog(res.body.maintenance_id);
  });
});

describe('PATCH /api/maintenance/:id/status', () => {
  it('Scheduled -> In Progress -> 200, started_at set, unit stays Under Maintenance; then -> Completed frees the unit', async () => {
    const unitId = UNIT_IDS.progress;
    const created = await agent.post('/api/maintenance').send({ inventory_id: unitId, maintenance_type: 'Cleaning' });
    expect(created.status).toBe(201);
    const id = created.body.maintenance_id;

    const inProgress = await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'In Progress' });
    expect(inProgress.status).toBe(200);
    expect(inProgress.body.status).toBe('In Progress');
    expect(inProgress.body.started_at).toBeTruthy();
    expect(await unitAvailability(unitId)).toBe('Under Maintenance');

    const completed = await agent
      .patch(`/api/maintenance/${id}/status`)
      .send({ status: 'Completed', actual_cost: 250 });
    expect(completed.status).toBe(200);
    expect(completed.body.status).toBe('Completed');
    expect(completed.body.completed_at).toBeTruthy();
    expect(completed.body.actual_cost).toBe('250.00');
    // The log was created without a quote, and completing it prices only the
    // bill — the estimate stays absent rather than being back-filled from it.
    expect(completed.body.estimated_cost).toBeNull();
    expect(await unitAvailability(unitId)).toBe('Available');

    await deleteLog(id);
  });

  it('completing without actual_cost -> 422, and the log stays open', async () => {
    const unitId = UNIT_IDS.noCost;
    const created = await agent.post('/api/maintenance').send({ inventory_id: unitId, maintenance_type: 'Cleaning' });
    expect(created.status).toBe(201);
    const id = created.body.maintenance_id;

    const res = await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'Completed' });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/actual_cost/i);

    // Nothing moved: the unit is still held and the log is still open, so a
    // rejected completion can be retried with the figure rather than leaving
    // a half-closed job behind.
    const after = await agent.get(`/api/maintenance/${id}`);
    expect(after.body.status).toBe('Scheduled');
    expect(after.body.completed_at).toBeNull();
    expect(await unitAvailability(unitId)).toBe('Under Maintenance');

    await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'Completed', actual_cost: 0 });
    await deleteLog(id);
    await pool.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', ['Available', unitId]);
  });

  it('an estimate survives completion — the quote and the bill are both kept', async () => {
    const unitId = UNIT_IDS.estimate;
    const created = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Corrective', estimated_cost: 400 });
    expect(created.status).toBe(201);
    expect(created.body.estimated_cost).toBe('400.00');
    expect(created.body.actual_cost).toBeNull();
    const id = created.body.maintenance_id;

    // Overrun: the job came in above its quote, and the record has to show
    // both figures or the variance is unanswerable after the fact.
    const completed = await agent
      .patch(`/api/maintenance/${id}/status`)
      .send({ status: 'Completed', actual_cost: 525.5 });
    expect(completed.status).toBe(200);
    expect(completed.body.estimated_cost).toBe('400.00');
    expect(completed.body.actual_cost).toBe('525.50');

    await deleteLog(id);
  });

  it('overlapping logs on one unit: completing the first leaves it Under Maintenance; completing the second frees it', async () => {
    const unitA = UNIT_IDS.overlapA;
    const first = await agent.post('/api/maintenance').send({ inventory_id: unitA, maintenance_type: 'Preventive' });
    const second = await agent.post('/api/maintenance').send({ inventory_id: unitA, maintenance_type: 'Cleaning' });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(await unitAvailability(unitA)).toBe('Under Maintenance');

    const completeFirst = await agent
      .patch(`/api/maintenance/${first.body.maintenance_id}/status`)
      .send({ status: 'Completed', actual_cost: 0 });
    expect(completeFirst.status).toBe(200);
    expect(await unitAvailability(unitA)).toBe('Under Maintenance');

    const completeSecond = await agent
      .patch(`/api/maintenance/${second.body.maintenance_id}/status`)
      .send({ status: 'Completed', actual_cost: 0 });
    expect(completeSecond.status).toBe(200);
    expect(await unitAvailability(unitA)).toBe('Available');

    await deleteLog(first.body.maintenance_id);
    await deleteLog(second.body.maintenance_id);
  });

  it('walks the full pipeline stage by stage, holding the unit until the end', async () => {
    const unitId = UNIT_IDS.pipeline;
    const created = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Corrective' });
    expect(created.status).toBe(201);
    const id = created.body.maintenance_id;

    for (const stage of ['Diagnosing', 'Awaiting Parts', 'In Progress', 'Testing']) {
      const res = await agent.patch(`/api/maintenance/${id}/status`).send({ status: stage });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(stage);
      // started_at is stamped on the first move off Scheduled and never
      // re-stamped; completed_at stays empty until the job actually finishes.
      expect(res.body.started_at).toBeTruthy();
      expect(res.body.completed_at).toBeNull();
      expect(await unitAvailability(unitId)).toBe('Under Maintenance');
    }

    const done = await agent
      .patch(`/api/maintenance/${id}/status`)
      .send({ status: 'Completed', actual_cost: 1200 });
    expect(done.status).toBe(200);
    expect(done.body.completed_at).toBeTruthy();
    expect(await unitAvailability(unitId)).toBe('Available');

    await deleteLog(id);
  });

  it('refuses to move backwards or sideways, and refuses to re-enter the first stage', async () => {
    const unitId = UNIT_IDS.illegal;
    const created = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Corrective' });
    const id = created.body.maintenance_id;

    await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'In Progress' });

    // Backwards along the pipeline.
    const back = await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'Diagnosing' });
    expect(back.status).toBe(409);

    // Onto itself — not a move at all.
    const sideways = await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'In Progress' });
    expect(sideways.status).toBe(409);

    // Nothing precedes the first stage, so it is never a legal target.
    const restart = await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'Scheduled' });
    expect(restart.status).toBe(409);

    const still = await agent.get(`/api/maintenance/${id}`);
    expect(still.body.status).toBe('In Progress');

    await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'Cancelled', note: 'cleanup' });
    await deleteLog(id);
  });

  it('cancelling requires a reason, frees the unit, and is terminal', async () => {
    const unitId = UNIT_IDS.cancel;
    const created = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Preventive' });
    const id = created.body.maintenance_id;
    expect(await unitAvailability(unitId)).toBe('Under Maintenance');

    const noNote = await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'Cancelled' });
    expect(noNote.status).toBe(422);
    expect(noNote.body.error).toMatch(/note/i);
    expect(await unitAvailability(unitId)).toBe('Under Maintenance');

    const cancelled = await agent
      .patch(`/api/maintenance/${id}/status`)
      .send({ status: 'Cancelled', note: 'Booked against the wrong unit' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('Cancelled');
    // A cancelled job never completed, and nothing was spent on it.
    expect(cancelled.body.completed_at).toBeNull();
    expect(cancelled.body.actual_cost).toBeNull();
    // Cancelling releases the unit exactly as completing does — the work is
    // over either way, and a held unit would have no other way out.
    expect(await unitAvailability(unitId)).toBe('Available');

    const reopen = await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'In Progress' });
    expect(reopen.status).toBe(409);

    await deleteLog(id);
  });

  it('a cancelled log does not hold a unit that another open log still needs', async () => {
    const unitId = UNIT_IDS.mixedTerminal;
    const first = await agent.post('/api/maintenance').send({ inventory_id: unitId, maintenance_type: 'Cleaning' });
    const second = await agent.post('/api/maintenance').send({ inventory_id: unitId, maintenance_type: 'Preventive' });

    // Cancelling one of two open logs must NOT free the unit — the other job
    // is still outstanding. This is the refcount rule, exercised through the
    // terminal stage that does not mean "the work got done".
    const cancelFirst = await agent
      .patch(`/api/maintenance/${first.body.maintenance_id}/status`)
      .send({ status: 'Cancelled', note: 'Duplicate booking' });
    expect(cancelFirst.status).toBe(200);
    expect(await unitAvailability(unitId)).toBe('Under Maintenance');

    const completeSecond = await agent
      .patch(`/api/maintenance/${second.body.maintenance_id}/status`)
      .send({ status: 'Completed', actual_cost: 75 });
    expect(completeSecond.status).toBe(200);
    expect(await unitAvailability(unitId)).toBe('Available');

    await deleteLog(first.body.maintenance_id);
    await deleteLog(second.body.maintenance_id);
  });

  it('a Completed log is terminal -> 409; unknown id -> 404; junk target -> 400', async () => {
    // Seed log 3 (unit 3) is Completed.
    const onCompleted = await agent.patch('/api/maintenance/3/status').send({ status: 'In Progress' });
    expect(onCompleted.status).toBe(409);

    // Carries actual_cost so the 404 is genuinely about the missing log —
    // body validation runs before the lookup (this module's convention), so
    // an incomplete body would 422 first and this would stop testing 404.
    const unknown = await agent
      .patch('/api/maintenance/999999/status')
      .send({ status: 'Completed', actual_cost: 100 });
    expect(unknown.status).toBe(404);

    // 'Scheduled' is a real stage, so this is a state conflict (409), not a
    // malformed body. The distinction moved when transition legality stopped
    // being a fixed target whitelist and became a question about the log's
    // current stage: a value that is not a stage at all is still 400.
    const backwards = await agent.patch('/api/maintenance/3/status').send({ status: 'Scheduled' });
    expect(backwards.status).toBe(409);

    const junk = await agent.patch('/api/maintenance/3/status').send({ status: 'Sorting Socks' });
    expect(junk.status).toBe(400);
  });
});

describe('PATCH /api/maintenance/:id — revise estimate', () => {
  it('revises the estimate on a Scheduled log, and a follow-up GET reflects it', async () => {
    const unitId = UNIT_IDS.estimate;
    const created = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Corrective', estimated_cost: 300 });
    expect(created.status).toBe(201);
    const id = created.body.maintenance_id;

    const revised = await agent.patch(`/api/maintenance/${id}`).send({ estimated_cost: 450.5 });
    expect(revised.status).toBe(200);
    expect(revised.body.estimated_cost).toBe('450.50');

    const after = await agent.get(`/api/maintenance/${id}`);
    expect(after.body.estimated_cost).toBe('450.50');

    await deleteLog(id);
    await pool.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', ['Available', unitId]);
  });

  it('revises the estimate again once the log has moved to In Progress', async () => {
    const unitId = UNIT_IDS.estimate;
    const created = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Corrective', estimated_cost: 300 });
    const id = created.body.maintenance_id;
    await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'In Progress' });

    const revised = await agent.patch(`/api/maintenance/${id}`).send({ estimated_cost: 600 });
    expect(revised.status).toBe(200);
    expect(revised.body.estimated_cost).toBe('600.00');
    expect(revised.body.status).toBe('In Progress');

    await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'Completed', actual_cost: 0 });
    await deleteLog(id);
    await pool.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', ['Available', unitId]);
  });

  it('clearing the estimate back to null is legal', async () => {
    const unitId = UNIT_IDS.estimate;
    const created = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Corrective', estimated_cost: 300 });
    const id = created.body.maintenance_id;

    const cleared = await agent.patch(`/api/maintenance/${id}`).send({ estimated_cost: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.estimated_cost).toBeNull();

    await deleteLog(id);
    await pool.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', ['Available', unitId]);
  });

  it('revising writes no event — overwrite, not a stage move (ADR-0026 amendment)', async () => {
    const unitId = UNIT_IDS.estimate;
    const created = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Corrective', estimated_cost: 300 });
    const id = created.body.maintenance_id;

    const [before] = await pool.query('SELECT COUNT(*) AS n FROM Maintenance_Events WHERE maintenance_id = ?', [id]);

    const revised = await agent.patch(`/api/maintenance/${id}`).send({ estimated_cost: 700 });
    expect(revised.status).toBe(200);
    expect(revised.body.events).toHaveLength(before[0].n);

    const [after] = await pool.query('SELECT COUNT(*) AS n FROM Maintenance_Events WHERE maintenance_id = ?', [id]);
    expect(after[0].n).toBe(before[0].n);

    await deleteLog(id);
    await pool.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', ['Available', unitId]);
  });

  it('a Completed or Cancelled log rejects the edit -> 409, and the value is unchanged', async () => {
    const unitId = UNIT_IDS.estimate;
    const completedLog = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Corrective', estimated_cost: 300 });
    const completedId = completedLog.body.maintenance_id;
    await agent.patch(`/api/maintenance/${completedId}/status`).send({ status: 'Completed', actual_cost: 300 });

    const onCompleted = await agent.patch(`/api/maintenance/${completedId}`).send({ estimated_cost: 999 });
    expect(onCompleted.status).toBe(409);
    const stillCompleted = await agent.get(`/api/maintenance/${completedId}`);
    expect(stillCompleted.body.estimated_cost).toBe('300.00');
    await deleteLog(completedId);

    const cancelledLog = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Corrective', estimated_cost: 300 });
    const cancelledId = cancelledLog.body.maintenance_id;
    await agent.patch(`/api/maintenance/${cancelledId}/status`).send({ status: 'Cancelled', note: 'cleanup' });

    const onCancelled = await agent.patch(`/api/maintenance/${cancelledId}`).send({ estimated_cost: 999 });
    expect(onCancelled.status).toBe(409);
    const stillCancelled = await agent.get(`/api/maintenance/${cancelledId}`);
    expect(stillCancelled.body.estimated_cost).toBe('300.00');
    await deleteLog(cancelledId);
  });

  it('unknown log id -> 404', async () => {
    const res = await agent.patch('/api/maintenance/999999').send({ estimated_cost: 100 });
    expect(res.status).toBe(404);
  });

  it('bad money -> 400: negative, non-numeric string, and over MONEY_MAX', async () => {
    const unitId = UNIT_IDS.estimate;
    const created = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Corrective' });
    const id = created.body.maintenance_id;

    const negative = await agent.patch(`/api/maintenance/${id}`).send({ estimated_cost: -1 });
    expect(negative.status).toBe(400);

    const junk = await agent.patch(`/api/maintenance/${id}`).send({ estimated_cost: 'lots' });
    expect(junk.status).toBe(400);

    const tooBig = await agent.patch(`/api/maintenance/${id}`).send({ estimated_cost: 100000000 });
    expect(tooBig.status).toBe(400);

    await deleteLog(id);
    await pool.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', ['Available', unitId]);
  });
});

describe('GET /api/maintenance', () => {
  it('returns the paginated shape and honors the inventory filter', async () => {
    const res = await agent.get('/api/maintenance?inventory=9');
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(20);
    expect(typeof res.body.total).toBe('number');
    expect(res.body.rows.every((row) => row.inventory_id === 9)).toBe(true);
    expect(res.body.rows.some((row) => row.maintenance_id === 2)).toBe(true);
  });

  it('junk status filter -> 422', async () => {
    const res = await agent.get('/api/maintenance?status=Bogus');
    expect(res.status).toBe(422);
  });

  it('?page=&pageSize= paginates and clamps; junk pageSize -> 400', async () => {
    const res = await agent.get('/api/maintenance?pageSize=1');
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBeLessThanOrEqual(1);

    const clamped = await agent.get('/api/maintenance?pageSize=99999');
    expect(clamped.body.pageSize).toBe(100);

    const junk = await agent.get('/api/maintenance?pageSize=-5');
    expect(junk.status).toBe(400);
  });
});

describe('Maintenance_Events — stage history', () => {
  it('creating a log opens its history with a from-nothing event, attributed to the session user', async () => {
    const unitId = UNIT_IDS.events;
    const created = await agent
      .post('/api/maintenance')
      .send({ inventory_id: unitId, maintenance_type: 'Preventive', description: 'Annual service' });
    expect(created.status).toBe(201);
    const id = created.body.maintenance_id;

    expect(created.body.events).toHaveLength(1);
    expect(created.body.events[0].from_stage).toBeNull();
    expect(created.body.events[0].to_stage).toBe('Scheduled');
    // Attribution comes from the session, never the body — the whole point of
    // an audit row is that the caller cannot choose its actor.
    expect(created.body.events[0].recorded_by_name).toBeTruthy();

    await deleteLog(id);
    await pool.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', ['Available', unitId]);
  });

  it('every stage change appends exactly one event, in order, carrying its note', async () => {
    const unitId = UNIT_IDS.eventsWalk;
    const created = await agent.post('/api/maintenance').send({ inventory_id: unitId, maintenance_type: 'Corrective' });
    const id = created.body.maintenance_id;

    await agent
      .patch(`/api/maintenance/${id}/status`)
      .send({ status: 'Diagnosing', note: 'Sent for assessment' });
    const final = await agent
      .patch(`/api/maintenance/${id}/status`)
      .send({ status: 'Completed', actual_cost: 300 });

    expect(final.status).toBe(200);
    const events = final.body.events;
    expect(events).toHaveLength(3);
    expect(events.map((e) => [e.from_stage, e.to_stage])).toEqual([
      [null, 'Scheduled'],
      ['Scheduled', 'Diagnosing'],
      ['Diagnosing', 'Completed'],
    ]);
    expect(events[1].note).toBe('Sent for assessment');
    // No note supplied on the last move — recorded as absent rather than ''.
    expect(events[2].note).toBeNull();

    await deleteLog(id);
  });

  it('a rejected move writes no event — the history cannot record something that did not happen', async () => {
    const unitId = UNIT_IDS.eventsReject;
    const created = await agent.post('/api/maintenance').send({ inventory_id: unitId, maintenance_type: 'Cleaning' });
    const id = created.body.maintenance_id;

    await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'Testing' });
    const backwards = await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'Diagnosing' });
    expect(backwards.status).toBe(409);

    const after = await agent.get(`/api/maintenance/${id}`);
    expect(after.body.events).toHaveLength(2);
    expect(after.body.events.some((e) => e.to_stage === 'Diagnosing')).toBe(false);

    await agent.patch(`/api/maintenance/${id}/status`).send({ status: 'Cancelled', note: 'cleanup' });
    await deleteLog(id);
  });

  it('deleting a log takes its events with it (CASCADE)', async () => {
    const unitId = UNIT_IDS.eventsCascade;
    const created = await agent.post('/api/maintenance').send({ inventory_id: unitId, maintenance_type: 'Cleaning' });
    const id = created.body.maintenance_id;

    const [before] = await pool.query('SELECT COUNT(*) AS n FROM Maintenance_Events WHERE maintenance_id = ?', [id]);
    expect(before[0].n).toBeGreaterThan(0);

    // The FK is CASCADE precisely so this works: every maintenance fixture in
    // the suite deletes its logs in teardown, and RESTRICT would make that
    // impossible once events exist.
    await deleteLog(id);

    const [after] = await pool.query('SELECT COUNT(*) AS n FROM Maintenance_Events WHERE maintenance_id = ?', [id]);
    expect(after[0].n).toBe(0);

    await pool.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', ['Available', unitId]);
  });

  it('seed integrity: every seeded log ends on the stage its last event recorded', async () => {
    // The log carries where a job is now; the events carry how it got there.
    // If a seed row disagreed with its own history, the tracker would render
    // a timeline that contradicts the badge beside it.
    const [rows] = await pool.query(
      `SELECT m.maintenance_id, m.status AS log_stage, e.to_stage AS latest
         FROM Maintenance_Logs m
         JOIN Maintenance_Events e ON e.event_id = (
           SELECT e2.event_id FROM Maintenance_Events e2
            WHERE e2.maintenance_id = m.maintenance_id
            ORDER BY e2.recorded_at DESC, e2.event_id DESC LIMIT 1)
        WHERE m.maintenance_id <= 7`
    );
    expect(rows).toHaveLength(7);
    for (const row of rows) {
      expect(row.latest).toBe(row.log_stage);
    }
  });
});

describe('GET /api/maintenance/:id — seed integrity', () => {
  it('log 1 exposes the damage-spawned assessment summary (assessment_id 1)', async () => {
    const res = await agent.get('/api/maintenance/1');
    expect(res.status).toBe(200);
    expect(res.body.assessment_id).toBe(1);
    expect(res.body.assessment_severity).toBe('Moderate');
    expect(res.body.assessment_description).toBeTruthy();
  });

  it('log 2 (standalone) exposes no assessment fields', async () => {
    const res = await agent.get('/api/maintenance/2');
    expect(res.status).toBe(200);
    expect(res.body.assessment_id).toBeNull();
    expect(res.body.assessment_severity).toBeNull();
  });

  it('unknown id -> 404', async () => {
    const res = await agent.get('/api/maintenance/999999');
    expect(res.status).toBe(404);
  });
});
