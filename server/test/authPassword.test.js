import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

let admin;
let staffAgent;
let staffId;

const USERNAME = `pwtest-${Date.now()}`;
const ORIGINAL_PASSWORD = 'originalPass1';
const NEW_PASSWORD = 'newPassword1';

beforeAll(async () => {
  admin = request.agent(app);
  const adminRes = await admin.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  expect(adminRes.status).toBe(200);

  // Own throwaway account — never a seeded one, since other suites log in
  // with seeded credentials mid-run.
  const createRes = await admin.post('/api/staff').send({
    username: USERNAME,
    password: ORIGINAL_PASSWORD,
    full_name: 'Password Change Test',
    role: 'Staff',
  });
  expect(createRes.status).toBe(201);
  staffId = createRes.body.staff_id;

  staffAgent = request.agent(app);
  const loginRes = await staffAgent.post('/api/auth/login').send({ username: USERNAME, password: ORIGINAL_PASSWORD });
  expect(loginRes.status).toBe(200);
});

afterAll(async () => {
  if (staffId) {
    await pool.query('DELETE FROM Staff_Users WHERE staff_id = ?', [staffId]);
  }
  await sessionStore.close();
  await pool.end();
});

describe('POST /api/auth/password', () => {
  it('401 unauthenticated', async () => {
    const res = await request(app)
      .post('/api/auth/password')
      .send({ current_password: ORIGINAL_PASSWORD, new_password: NEW_PASSWORD });
    expect(res.status).toBe(401);
  });

  it('wrong current password -> 400, never 401 (must not trigger a client logout)', async () => {
    const res = await staffAgent
      .post('/api/auth/password')
      .send({ current_password: 'not-the-right-password', new_password: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
  });

  it('too-short new password -> 400', async () => {
    const res = await staffAgent
      .post('/api/auth/password')
      .send({ current_password: ORIGINAL_PASSWORD, new_password: 'short' });
    expect(res.status).toBe(400);
  });

  it('success -> 204, then old password rejected and new password accepted', async () => {
    const changeRes = await staffAgent
      .post('/api/auth/password')
      .send({ current_password: ORIGINAL_PASSWORD, new_password: NEW_PASSWORD });
    expect(changeRes.status).toBe(204);

    const oldLogin = await request(app).post('/api/auth/login').send({ username: USERNAME, password: ORIGINAL_PASSWORD });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app).post('/api/auth/login').send({ username: USERNAME, password: NEW_PASSWORD });
    expect(newLogin.status).toBe(200);
  });
});
