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

const createdIds = [];

afterAll(async () => {
  if (createdIds.length > 0) {
    await pool.query('DELETE FROM Inventory WHERE inventory_id IN (?)', [createdIds]);
  }
  await sessionStore.close();
  await pool.end();
});

describe('GET /api/inventory', () => {
  it('401 without a session', async () => {
    const res = await request(app).get('/api/inventory');
    expect(res.status).toBe(401);
  });

  it('/summary 401 without a session', async () => {
    const res = await request(app).get('/api/inventory/summary');
    expect(res.status).toBe(401);
  });

  it('200 unfiltered -> paginated shape, at least all seeded units carrying category_name', async () => {
    const res = await agent.get('/api/inventory?pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(100);
    expect(typeof res.body.total).toBe('number');
    expect(res.body.rows.length).toBeGreaterThanOrEqual(40);
    for (const row of res.body.rows) {
      expect(typeof row.category_name).toBe('string');
      expect(row.category_name.length).toBeGreaterThan(0);
    }
  });

  it('filters against seed: availability, category, search, combined, and a bogus value', async () => {
    // Presence by serial, not an exact count/index-0 pick — vitest runs test
    // files in parallel against the same live DB, and other files
    // transiently flip units to Under Maintenance or Retired.
    const um = await agent.get('/api/inventory?availability=Under Maintenance');
    expect(um.status).toBe(200);
    expect(um.body.rows.some((r) => r.serial_number === 'GDSL60-009')).toBe(true);
    expect(um.body.rows.every((r) => r.availability === 'Under Maintenance')).toBe(true);

    const retired = await agent.get('/api/inventory?availability=Retired');
    expect(retired.status).toBe(200);
    expect(retired.body.rows.some((r) => r.serial_number === 'SDCF128-013')).toBe(true);
    expect(retired.body.rows.every((r) => r.availability === 'Retired')).toBe(true);

    const byCategory = await agent.get('/api/inventory?category=1');
    expect(byCategory.status).toBe(200);
    expect(byCategory.body.rows.length).toBeGreaterThanOrEqual(3);
    expect(byCategory.body.rows.every((r) => r.category_name === 'Camera Bodies')).toBe(true);

    const bySearch = await agent.get('/api/inventory?search=CN-R6M2');
    expect(bySearch.status).toBe(200);
    expect(bySearch.body.rows.some((r) => r.serial_number === 'CN-R6M2-001')).toBe(true);

    const combined = await agent.get('/api/inventory?availability=Available&category=2');
    expect(combined.status).toBe(200);
    expect(combined.body.rows.every((r) => r.availability === 'Available' && r.category_name === 'Lenses')).toBe(true);

    const bogus = await agent.get('/api/inventory?availability=Bogus');
    expect(bogus.status).toBe(400);
  });

  it('?page=&pageSize= paginates: shape, slice size, page-2 differs from page-1; clamps and rejects junk', async () => {
    const res = await agent.get('/api/inventory?page=1&pageSize=3');
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBe(3);

    const page2 = await agent.get('/api/inventory?page=2&pageSize=3');
    expect(page2.body.rows[0].inventory_id).not.toBe(res.body.rows[0].inventory_id);

    const clamped = await agent.get('/api/inventory?pageSize=99999');
    expect(clamped.body.pageSize).toBe(100);

    const junk = await agent.get('/api/inventory?pageSize=abc');
    expect(junk.status).toBe(400);
  });
});

describe('GET /api/inventory/summary', () => {
  it('ships every enum availability in enum order, counts as numbers', async () => {
    const res = await agent.get('/api/inventory/summary');
    expect(res.status).toBe(200);
    expect(res.body.by_availability.map((row) => row.availability)).toEqual([
      'Available',
      'Rented Out',
      'Under Maintenance',
      'Retired',
    ]);
    for (const row of res.body.by_availability) {
      expect(typeof row.count).toBe('number');
    }
  });

  it('each card count equals the filtered list total it links to (one source of truth)', async () => {
    // Retired is the lowest-churn availability across the parallel suites —
    // it's a terminal, one-way state (a unit never leaves Retired once set),
    // touched only by the Lost-item paths in damage.test.js/rentals.test.js,
    // unlike Available/Rented Out/Under Maintenance which flip back and
    // forth on nearly every checkout/return/maintenance test.
    const summary = await agent.get('/api/inventory/summary');
    const retiredCard = summary.body.by_availability.find((row) => row.availability === 'Retired');

    const list = await agent.get('/api/inventory?availability=Retired&pageSize=100');
    expect(list.status).toBe(200);
    expect(retiredCard.count).toBe(list.body.total);
  });
});

describe('GET /api/inventory/by-serial/:serial', () => {
  it('401 without a session', async () => {
    const res = await request(app).get('/api/inventory/by-serial/CN-R6M2-001');
    expect(res.status).toBe(401);
  });

  it('200 for a seeded serial -> full joined row shape matching GET /:id', async () => {
    const res = await agent.get('/api/inventory/by-serial/CN-R6M2-001');
    expect(res.status).toBe(200);
    expect(res.body.serial_number).toBe('CN-R6M2-001');
    expect(typeof res.body.inventory_id).toBe('number');
    expect(typeof res.body.category_name).toBe('string');
    expect(res.body.category_name.length).toBeGreaterThan(0);

    const byId = await agent.get(`/api/inventory/${res.body.inventory_id}`);
    expect(byId.status).toBe(200);
    expect(byId.body).toEqual(res.body);
  });

  it('200 as Staff (requireAuth, not requireAdmin)', async () => {
    const staffAgent = request.agent(app);
    const login = await staffAgent.post('/api/auth/login').send({ username: 'jcruz', password: 'staff123' });
    expect(login.status).toBe(200);

    const res = await staffAgent.get('/api/inventory/by-serial/CN-R6M2-001');
    expect(res.status).toBe(200);
    expect(res.body.serial_number).toBe('CN-R6M2-001');
  });

  it('404 for an unknown serial (exact match, not prefix)', async () => {
    const res = await agent.get('/api/inventory/by-serial/NO-SUCH-SERIAL-XYZ');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'No unit with this serial number' });

    // Exact match: a serial that only prefix-matches a real one must still 404.
    const prefixOnly = await agent.get('/api/inventory/by-serial/CN-R6M2');
    expect(prefixOnly.status).toBe(404);
  });

  it('400 for an over-length serial (> 100 chars)', async () => {
    const res = await agent.get(`/api/inventory/by-serial/${'X'.repeat(101)}`);
    expect(res.status).toBe(400);
  });
});

describe('inventory CRUD', () => {
  const runTag = `${Date.now()}`.slice(-8);
  const SERIAL = `TST-${runTag}`;

  let createdId;

  it('POST valid unit -> 201; duplicate serial -> 409; unknown category_id -> 422; negative daily_rate -> 400; missing model -> 400', async () => {
    const res = await agent.post('/api/inventory').send({
      category_id: 1,
      serial_number: SERIAL,
      model: 'Test Model',
      brand: 'Test Brand',
      daily_rate: 100,
      replacement_cost: 25000,
      condition_notes: 'Brand new',
      acquired_date: '2026-01-01',
    });
    expect(res.status).toBe(201);
    expect(res.body.serial_number).toBe(SERIAL);
    expect(res.body.category_name).toBe('Camera Bodies');
    createdId = res.body.inventory_id;
    createdIds.push(createdId);

    const dup = await agent.post('/api/inventory').send({
      category_id: 1,
      serial_number: SERIAL,
      model: 'Another Model',
      daily_rate: 50,
      replacement_cost: 25000,
    });
    expect(dup.status).toBe(409);
    expect(dup.body).toEqual({ error: 'A unit with this serial number already exists' });

    const unknownCategory = await agent.post('/api/inventory').send({
      category_id: 9999,
      serial_number: `${SERIAL}-B`,
      model: 'Model B',
      daily_rate: 50,
      replacement_cost: 25000,
    });
    expect(unknownCategory.status).toBe(422);

    const negativeRate = await agent.post('/api/inventory').send({
      category_id: 1,
      serial_number: `${SERIAL}-C`,
      model: 'Model C',
      daily_rate: -5,
      replacement_cost: 25000,
    });
    expect(negativeRate.status).toBe(400);

    const missingModel = await agent.post('/api/inventory').send({
      category_id: 1,
      serial_number: `${SERIAL}-D`,
      daily_rate: 50,
      replacement_cost: 25000,
    });
    expect(missingModel.status).toBe(400);
  });

  it('replacement_cost is required and must be > 0 (ADR-0035): missing -> 400, zero -> 400, and no row is written', async () => {
    const missing = await agent.post('/api/inventory').send({
      category_id: 1,
      serial_number: `${SERIAL}-NORC`,
      model: 'No Replacement Cost',
      daily_rate: 50,
    });
    expect(missing.status).toBe(400);

    const zero = await agent.post('/api/inventory').send({
      category_id: 1,
      serial_number: `${SERIAL}-ZRC`,
      model: 'Zero Replacement Cost',
      daily_rate: 50,
      replacement_cost: 0,
    });
    expect(zero.status).toBe(400);

    const [rows] = await pool.query('SELECT inventory_id FROM Inventory WHERE serial_number IN (?, ?)', [
      `${SERIAL}-NORC`,
      `${SERIAL}-ZRC`,
    ]);
    expect(rows).toHaveLength(0);
  });

  it('future acquired_date -> 400 on both POST and PUT; nothing written', async () => {
    // Tomorrow on the LOCAL calendar — must agree with the DB server's own
    // CURDATE(), same reasoning as the checkout date-precheck tests.
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const tomorrow = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    const futurePost = await agent.post('/api/inventory').send({
      category_id: 1,
      serial_number: `${SERIAL}-FUTURE`,
      model: 'Future Model',
      daily_rate: 50,
      replacement_cost: 25000,
      acquired_date: tomorrow,
    });
    expect(futurePost.status).toBe(400);

    const [rows] = await pool.query('SELECT inventory_id FROM Inventory WHERE serial_number = ?', [`${SERIAL}-FUTURE`]);
    expect(rows).toHaveLength(0);

    const futurePut = await agent.put(`/api/inventory/${createdId}`).send({
      category_id: 1,
      serial_number: SERIAL,
      model: 'Test Model',
      daily_rate: 100,
      replacement_cost: 25000,
      acquired_date: tomorrow,
    });
    expect(futurePut.status).toBe(400);

    const [current] = await pool.query('SELECT acquired_date FROM Inventory WHERE inventory_id = ?', [createdId]);
    expect(current[0].acquired_date).toBe('2026-01-01'); // unchanged from the earlier valid POST
  });

  it('PUT updates model/rate -> 200; body with availability is ignored; PUT /9999 -> 404', async () => {
    const res = await agent.put(`/api/inventory/${createdId}`).send({
      category_id: 1,
      serial_number: SERIAL,
      model: 'Updated Model',
      brand: 'Test Brand',
      daily_rate: 150,
      replacement_cost: 25000,
      availability: 'Available', // must be ignored -- state unchanged by PUT
    });
    expect(res.status).toBe(200);
    expect(res.body.model).toBe('Updated Model');
    expect(res.body.daily_rate).toBe('150.00');
    expect(res.body.availability).toBe('Available'); // unit was created Available and stays so

    const notFound = await agent.put('/api/inventory/9999').send({
      category_id: 1,
      serial_number: `${SERIAL}-notfound`,
      model: 'X',
      daily_rate: 1,
      replacement_cost: 25000,
    });
    expect(notFound.status).toBe(404);
  });

  it('PATCH /:id/availability enforces the manual availability-flip rules on a test-created unit', async () => {
    // 'Under Maintenance' is NOT a manual target any more: a unit enters
    // maintenance by having a job booked against it (POST /api/maintenance),
    // so that this endpoint can never leave a unit held with no log explaining
    // why and no way back out.
    const toUM = await agent.patch(`/api/inventory/${createdId}/availability`).send({
      availability: 'Under Maintenance',
    });
    expect(toUM.status).toBe(422);

    const toRetired = await agent.patch(`/api/inventory/${createdId}/availability`).send({
      availability: 'Retired',
    });
    expect(toRetired.status).toBe(200);
    expect(toRetired.body.availability).toBe('Retired');

    const noOp = await agent.patch(`/api/inventory/${createdId}/availability`).send({
      availability: 'Retired',
    });
    expect(noOp.status).toBe(200);
    expect(noOp.body.availability).toBe('Retired');

    const toAvailable = await agent.patch(`/api/inventory/${createdId}/availability`).send({
      availability: 'Available',
    });
    expect(toAvailable.status).toBe(422);

    const toRentedOut = await agent.patch(`/api/inventory/${createdId}/availability`).send({
      availability: 'Rented Out',
    });
    expect(toRentedOut.status).toBe(422);

    // Seeded Rented Out unit (inventory_id 1) -> manual flip rejected.
    const rentedOutSource = await agent.patch('/api/inventory/1/availability').send({
      availability: 'Retired',
    });
    expect(rentedOutSource.status).toBe(409);

    const unknownId = await agent.patch('/api/inventory/9999/availability').send({
      availability: 'Retired',
    });
    expect(unknownId.status).toBe(404);

    const bogusValue = await agent.patch(`/api/inventory/${createdId}/availability`).send({
      availability: 'Bogus',
    });
    expect(bogusValue.status).toBe(400);
  });

  it('GET /:id/history -> 200 []; GET /9999/history -> 404', async () => {
    const res = await agent.get(`/api/inventory/${createdId}/history`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);

    const notFound = await agent.get('/api/inventory/9999/history');
    expect(notFound.status).toBe(404);
  });
});
