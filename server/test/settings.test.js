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

// Original seed values (db/seed.sql) — restored after any test that PUTs,
// since Settings is a singleton shared by the whole parallel test suite.
const SEED_SETTINGS = {
  daily_penalty_rate: 150.0,
  deposit_percentage: 10.0,
  shop_name: 'GGF Rentals',
  shop_address: '210 Aguirre Ave, BF Homes, Parañaque City',
  shop_phone: '(02) 8234-5678',
};

afterAll(async () => {
  // Restore the seed values — idempotent across re-runs.
  await admin.put('/api/settings').send(SEED_SETTINGS);
  await sessionStore.close();
  await pool.end();
});

describe('GET /api/settings', () => {
  it('401 without a session', async () => {
    const res = await request(app).get('/api/settings');
    expect(res.status).toBe(401);
  });

  it('200 as Staff -> includes shop identity fields', async () => {
    const res = await staff.get('/api/settings');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      shop_name: SEED_SETTINGS.shop_name,
      shop_address: SEED_SETTINGS.shop_address,
      shop_phone: SEED_SETTINGS.shop_phone,
    });
  });

  it('200 as admin -> seed value 150.00', async () => {
    const res = await admin.get('/api/settings');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ daily_penalty_rate: '150.00', deposit_percentage: '10.00' });
    expect(res.body.setting_id).toBeDefined();
    expect(res.body.updated_at).toBeDefined();
  });
});

describe('PUT /api/settings', () => {
  it('403 as Staff (unchanged admin-only)', async () => {
    const res = await staff.put('/api/settings').send({ ...SEED_SETTINGS, daily_penalty_rate: 200 });
    expect(res.status).toBe(403);
    expect(res.body.error).toBeTruthy();
  });

  it('200 with the new value; GET reads back 200.00', async () => {
    const putRes = await admin.put('/api/settings').send({ ...SEED_SETTINGS, daily_penalty_rate: 200 });
    expect(putRes.status).toBe(200);
    expect(putRes.body).toMatchObject({ daily_penalty_rate: '200.00' });

    const getRes = await admin.get('/api/settings');
    expect(getRes.status).toBe(200);
    expect(getRes.body).toMatchObject({ daily_penalty_rate: '200.00' });

    // Restore immediately so other tests in this file see the seed rate.
    await admin.put('/api/settings').send(SEED_SETTINGS);
  });

  it('negative -> 400', async () => {
    const res = await admin.put('/api/settings').send({ ...SEED_SETTINGS, daily_penalty_rate: -5 });
    expect(res.status).toBe(400);
  });

  it('missing -> 400', async () => {
    const res = await admin.put('/api/settings').send({});
    expect(res.status).toBe(400);
  });

  it('non-numeric -> 400', async () => {
    const res = await admin.put('/api/settings').send({ ...SEED_SETTINGS, daily_penalty_rate: 'abc' });
    expect(res.status).toBe(400);
  });

  it('deposit_percentage above 100 -> 400 (percent bound, not the money bound)', async () => {
    const res = await admin.put('/api/settings').send({ ...SEED_SETTINGS, deposit_percentage: 150 });
    expect(res.status).toBe(400);
  });

  it('200 with a new deposit_percentage; GET reads it back', async () => {
    const putRes = await admin.put('/api/settings').send({ ...SEED_SETTINGS, deposit_percentage: 12.5 });
    expect(putRes.status).toBe(200);
    expect(putRes.body).toMatchObject({ deposit_percentage: '12.50' });

    const getRes = await admin.get('/api/settings');
    expect(getRes.body).toMatchObject({ deposit_percentage: '12.50' });

    // Restore immediately so other tests in this file see the seed rate.
    await admin.put('/api/settings').send(SEED_SETTINGS);
  });

  it('200 as Admin with valid shop fields -> persisted on re-GET', async () => {
    const putRes = await admin.put('/api/settings').send({
      ...SEED_SETTINGS,
      shop_name: 'Test Shop Name',
      shop_address: 'Test Address',
      shop_phone: '09171234567',
    });
    expect(putRes.status).toBe(200);
    expect(putRes.body).toMatchObject({
      shop_name: 'Test Shop Name',
      shop_address: 'Test Address',
      shop_phone: '09171234567',
    });

    const getRes = await admin.get('/api/settings');
    expect(getRes.status).toBe(200);
    expect(getRes.body).toMatchObject({
      shop_name: 'Test Shop Name',
      shop_address: 'Test Address',
      shop_phone: '09171234567',
    });

    // Restore immediately so other tests in this file see the seed values.
    await admin.put('/api/settings').send(SEED_SETTINGS);
  });

  it('shop_name empty -> 400', async () => {
    const res = await admin.put('/api/settings').send({ ...SEED_SETTINGS, shop_name: '' });
    expect(res.status).toBe(400);
  });

  it('shop_name too long -> 400', async () => {
    const res = await admin.put('/api/settings').send({ ...SEED_SETTINGS, shop_name: 'x'.repeat(151) });
    expect(res.status).toBe(400);
  });
});
