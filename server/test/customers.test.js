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
    await pool.query('DELETE FROM Customers WHERE customer_id IN (?)', [createdIds]);
  }
  await sessionStore.close();
  await pool.end();
});

describe('GET /api/customers', () => {
  it('401 without a session', async () => {
    const res = await request(app).get('/api/customers');
    expect(res.status).toBe(401);
  });
});

describe('customers CRUD', () => {
  // Unique per run so a leftover row from a prior (interrupted) run can never
  // collide with the uq_customers_gov_hash unique index.
  const runTag = `${Date.now()}`.slice(-6);
  const FULL_GOV_ID = `X-99 ${runTag}`;
  const LAST4 = runTag.slice(-4);

  let createdId;

  it('POST full profile with gov_id_number -> 201; response never carries the raw number or hash', async () => {
    const res = await agent.post('/api/customers').send({
      first_name: 'Test',
      last_name: 'Customer',
      phone: '09171112222',
      email: 'test.customer@example.com',
      address: '1 Test St, Test City',
      gov_id_type: "Driver's License",
      gov_id_number: FULL_GOV_ID,
    });

    expect(res.status).toBe(201);
    expect(res.body.gov_id_type).toBe("Driver's License");
    expect(res.body.gov_id_last4).toBe(LAST4);
    expect(res.body.gov_id_number).toBeUndefined();
    expect(res.body.gov_id_hash).toBeUndefined();
    createdId = res.body.customer_id;
    createdIds.push(createdId);

    const getRes = await agent.get(`/api/customers/${createdId}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.gov_id_type).toBe("Driver's License");
    expect(getRes.body.gov_id_last4).toBe(LAST4);
    expect(getRes.body.gov_id_number).toBeUndefined();
    expect(getRes.body.gov_id_hash).toBeUndefined();
  });

  it('POST a second customer with the same gov-ID (different formatting/case) -> 409', async () => {
    const res = await agent.post('/api/customers').send({
      first_name: 'Another',
      last_name: 'Person',
      gov_id_type: 'Passport',
      gov_id_number: `x99-${runTag}`, // same normalized value, different case/format
    });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'A customer with this gov-ID already exists' });
  });

  it('POST with gov_id_type but no number (and vice versa) -> 400; missing last_name -> 400', async () => {
    const typeOnly = await agent.post('/api/customers').send({
      first_name: 'A',
      last_name: 'B',
      gov_id_type: 'Passport',
    });
    expect(typeOnly.status).toBe(400);

    const numberOnly = await agent.post('/api/customers').send({
      first_name: 'A',
      last_name: 'B',
      gov_id_number: '12345678',
    });
    expect(numberOnly.status).toBe(400);

    const missingLastName = await agent.post('/api/customers').send({
      first_name: 'A',
    });
    expect(missingLastName.status).toBe(400);
  });

  it('GET ?search= hits name/phone/last4/full-number, misses return an empty page', async () => {
    const byName = await agent.get('/api/customers?search=Rey');
    expect(byName.status).toBe(200);
    expect(byName.body.rows.some((c) => c.first_name === 'Ana' && c.last_name === 'Reyes')).toBe(true);

    const byPhone = await agent.get('/api/customers?search=0917');
    expect(byPhone.status).toBe(200);
    expect(byPhone.body.rows.length).toBeGreaterThan(0);

    const byLast4 = await agent.get('/api/customers?search=4821');
    expect(byLast4.status).toBe(200);
    expect(byLast4.body.rows.some((c) => c.last_name === 'Reyes')).toBe(true);

    const byFullNumber = await agent.get(`/api/customers?search=${encodeURIComponent(FULL_GOV_ID)}`);
    expect(byFullNumber.status).toBe(200);
    expect(byFullNumber.body.rows.some((c) => c.customer_id === createdId)).toBe(true);

    const miss = await agent.get('/api/customers?search=zzzNoSuchMatchzzz');
    expect(miss.status).toBe(200);
    expect(miss.body.rows).toEqual([]);
    expect(miss.body.total).toBe(0);
  });

  it('GET ?search=% is treated as a literal, not a wildcard -> does not match every customer', async () => {
    const res = await agent.get('/api/customers?search=%25'); // literal "%"
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBe(0);
  });

  it('GET ?page=&pageSize= paginates: shape, slice size, and page-2 differs from page-1', async () => {
    const res = await agent.get('/api/customers?page=1&pageSize=1');
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(1);
    expect(res.body.rows.length).toBe(1);
    expect(typeof res.body.total).toBe('number');
    expect(res.body.total).toBeGreaterThan(1);

    const page2 = await agent.get('/api/customers?page=2&pageSize=1');
    expect(page2.status).toBe(200);
    expect(page2.body.rows[0].customer_id).not.toBe(res.body.rows[0].customer_id);
  });

  it('GET ?pageSize= is clamped to the max, and junk page/pageSize -> 400', async () => {
    const clamped = await agent.get('/api/customers?pageSize=99999');
    expect(clamped.status).toBe(200);
    expect(clamped.body.pageSize).toBe(100);

    const junkPage = await agent.get('/api/customers?page=0');
    expect(junkPage.status).toBe(400);

    const junkPageSize = await agent.get('/api/customers?pageSize=abc');
    expect(junkPageSize.status).toBe(400);
  });

  it('PUT /:id updates phone without gov-ID fields -> stored gov-ID untouched; PUT /9999 -> 404', async () => {
    const res = await agent.put(`/api/customers/${createdId}`).send({
      first_name: 'Test',
      last_name: 'Customer',
      phone: '09179998888',
    });
    expect(res.status).toBe(200);
    expect(res.body.phone).toBe('09179998888');
    expect(res.body.gov_id_type).toBe("Driver's License");
    expect(res.body.gov_id_last4).toBe(LAST4);

    const notFound = await agent.put('/api/customers/9999').send({
      first_name: 'X',
      last_name: 'Y',
    });
    expect(notFound.status).toBe(404);
  });

  it('PATCH /:id/active flips is_active both directions (on a customer created by this test)', async () => {
    const off = await agent.patch(`/api/customers/${createdId}/active`).send({ is_active: false });
    expect(off.status).toBe(200);
    expect(off.body.is_active).toBe(0);

    const on = await agent.patch(`/api/customers/${createdId}/active`).send({ is_active: true });
    expect(on.status).toBe(200);
    expect(on.body.is_active).toBe(1);
  });

  it('GET /:id/rentals -> 200 []; GET /9999/rentals -> 404', async () => {
    const res = await agent.get(`/api/customers/${createdId}/rentals`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);

    const notFound = await agent.get('/api/customers/9999/rentals');
    expect(notFound.status).toBe(404);
  });
});
