import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

let admin;
let staff;

beforeAll(async () => {
  admin = request.agent(app);
  const adminRes = await admin.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  expect(adminRes.status).toBe(200);

  staff = request.agent(app);
  const staffRes = await staff.post('/api/auth/login').send({ username: 'jcruz', password: 'staff123' });
  expect(staffRes.status).toBe(200);
});

afterAll(async () => {
  // Restore the seed rate — idempotent across re-runs.
  await admin.put('/api/settings').send({ daily_penalty_rate: 150.0 });
  await sessionStore.close();
  await pool.end();
});

describe('GET /api/settings', () => {
  it('401 without a session', async () => {
    const res = await request(app).get('/api/settings');
    expect(res.status).toBe(401);
  });

  it('403 as Staff (completes the graded seven-route sweep)', async () => {
    const res = await staff.get('/api/settings');
    expect(res.status).toBe(403);
    expect(res.body.error).toBeTruthy();
  });

  it('200 as admin -> seed value 150.00', async () => {
    const res = await admin.get('/api/settings');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ daily_penalty_rate: '150.00' });
    expect(res.body.setting_id).toBeDefined();
    expect(res.body.updated_at).toBeDefined();
  });
});

describe('PUT /api/settings', () => {
  it('403 as Staff', async () => {
    const res = await staff.put('/api/settings').send({ daily_penalty_rate: 200 });
    expect(res.status).toBe(403);
    expect(res.body.error).toBeTruthy();
  });

  it('200 with the new value; GET reads back 200.00', async () => {
    const putRes = await admin.put('/api/settings').send({ daily_penalty_rate: 200 });
    expect(putRes.status).toBe(200);
    expect(putRes.body).toMatchObject({ daily_penalty_rate: '200.00' });

    const getRes = await admin.get('/api/settings');
    expect(getRes.status).toBe(200);
    expect(getRes.body).toMatchObject({ daily_penalty_rate: '200.00' });
  });

  it('negative -> 400', async () => {
    const res = await admin.put('/api/settings').send({ daily_penalty_rate: -5 });
    expect(res.status).toBe(400);
  });

  it('missing -> 400', async () => {
    const res = await admin.put('/api/settings').send({});
    expect(res.status).toBe(400);
  });

  it('non-numeric -> 400', async () => {
    const res = await admin.put('/api/settings').send({ daily_penalty_rate: 'abc' });
    expect(res.status).toBe(400);
  });
});
