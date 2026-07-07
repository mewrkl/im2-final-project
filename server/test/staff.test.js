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

const createdIds = [];

afterAll(async () => {
  if (createdIds.length > 0) {
    await pool.query('DELETE FROM Staff_Users WHERE staff_id IN (?)', [createdIds]);
  }
  await sessionStore.close();
  await pool.end();
});

describe('GET /api/staff', () => {
  it('401 without a session', async () => {
    const res = await request(app).get('/api/staff');
    expect(res.status).toBe(401);
  });
});

describe('graded RBAC sweep: all five staff routes -> 403 as Staff', () => {
  it('GET / -> 403', async () => {
    const res = await staff.get('/api/staff');
    expect(res.status).toBe(403);
    expect(res.body.error).toBeTruthy();
  });

  it('POST / -> 403', async () => {
    const res = await staff.post('/api/staff').send({
      username: 'nope', password: 'password1', full_name: 'Nope', role: 'Staff',
    });
    expect(res.status).toBe(403);
    expect(res.body.error).toBeTruthy();
  });

  it('GET /:id -> 403', async () => {
    const res = await staff.get('/api/staff/1');
    expect(res.status).toBe(403);
    expect(res.body.error).toBeTruthy();
  });

  it('PUT /:id -> 403', async () => {
    const res = await staff.put('/api/staff/1').send({ full_name: 'X', role: 'Staff' });
    expect(res.status).toBe(403);
    expect(res.body.error).toBeTruthy();
  });

  it('PATCH /:id/active -> 403', async () => {
    const res = await staff.patch('/api/staff/1/active').send({ is_active: false });
    expect(res.status).toBe(403);
    expect(res.body.error).toBeTruthy();
  });
});

describe('GET /api/staff as admin', () => {
  it('returns the 3 seeded accounts, no password_hash key on any row, ordered by full name', async () => {
    const res = await admin.get('/api/staff');
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(3);

    for (const row of res.body) {
      expect(row.password_hash).toBeUndefined();
    }

    const names = res.body.map((r) => r.full_name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    expect(names).toEqual(sorted);

    expect(res.body.some((r) => r.username === 'admin')).toBe(true);
    expect(res.body.some((r) => r.username === 'jcruz')).toBe(true);
    expect(res.body.some((r) => r.username === 'rdela')).toBe(true);
  });
});

describe('staff CRUD (admin)', () => {
  const runTag = `${Date.now()}`.slice(-8);
  const username = `t${runTag}`;
  let createdId;

  it('POST valid -> 201 safe row; new user can log in (bcrypt cost 10 round-trip)', async () => {
    const res = await admin.post('/api/staff').send({
      username,
      password: 'password1',
      full_name: 'Test Staffer',
      role: 'Staff',
    });
    expect(res.status).toBe(201);
    expect(res.body.username).toBe(username);
    expect(res.body.password_hash).toBeUndefined();
    createdId = res.body.staff_id;
    createdIds.push(createdId);

    const freshAgent = request.agent(app);
    const loginRes = await freshAgent.post('/api/auth/login').send({ username, password: 'password1' });
    expect(loginRes.status).toBe(200);
  });

  it('POST duplicate username -> 409', async () => {
    const res = await admin.post('/api/staff').send({
      username,
      password: 'password1',
      full_name: 'Dup',
      role: 'Staff',
    });
    expect(res.status).toBe(409);
  });

  it('POST password of 7 chars -> 400', async () => {
    const res = await admin.post('/api/staff').send({
      username: `${username}b`,
      password: 'short12',
      full_name: 'Short Pass',
      role: 'Staff',
    });
    expect(res.status).toBe(400);
  });

  it('POST whitespace in username -> 400', async () => {
    const res = await admin.post('/api/staff').send({
      username: 'has space',
      password: 'password1',
      full_name: 'Spacey',
      role: 'Staff',
    });
    expect(res.status).toBe(400);
  });

  it('POST bogus role -> 400', async () => {
    const res = await admin.post('/api/staff').send({
      username: `${username}c`,
      password: 'password1',
      full_name: 'Bogus Role',
      role: 'SuperAdmin',
    });
    expect(res.status).toBe(400);
  });

  it('PUT updates full_name + role -> 200', async () => {
    const res = await admin.put(`/api/staff/${createdId}`).send({
      full_name: 'Test Staffer Updated',
      role: 'Administrator',
    });
    expect(res.status).toBe(200);
    expect(res.body.full_name).toBe('Test Staffer Updated');
    expect(res.body.role).toBe('Administrator');
  });

  it('PUT with a new password: old password now 401, new password logs in', async () => {
    const res = await admin.put(`/api/staff/${createdId}`).send({
      full_name: 'Test Staffer Updated',
      role: 'Administrator',
      password: 'password2',
    });
    expect(res.status).toBe(200);

    const oldLogin = await request(app).post('/api/auth/login').send({ username, password: 'password1' });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app).post('/api/auth/login').send({ username, password: 'password2' });
    expect(newLogin.status).toBe(200);
  });

  it('PUT on own account with role: Staff -> 422', async () => {
    const res = await admin.put('/api/staff/1').send({ full_name: 'Maria Santos', role: 'Staff' });
    expect(res.status).toBe(422);
  });

  it('PUT /9999 -> 404', async () => {
    const res = await admin.put('/api/staff/9999').send({ full_name: 'X', role: 'Staff' });
    expect(res.status).toBe(404);
  });

  it('PATCH /:id/active false -> 200 and that user\'s login -> 401; reactivate -> login works again', async () => {
    const off = await admin.patch(`/api/staff/${createdId}/active`).send({ is_active: false });
    expect(off.status).toBe(200);
    expect(off.body.is_active).toBe(0);

    const blockedLogin = await request(app).post('/api/auth/login').send({ username, password: 'password2' });
    expect(blockedLogin.status).toBe(401);

    const on = await admin.patch(`/api/staff/${createdId}/active`).send({ is_active: true });
    expect(on.status).toBe(200);
    expect(on.body.is_active).toBe(1);

    const restoredLogin = await request(app).post('/api/auth/login').send({ username, password: 'password2' });
    expect(restoredLogin.status).toBe(200);
  });

  it('PATCH own id false -> 422', async () => {
    const res = await admin.patch('/api/staff/1/active').send({ is_active: false });
    expect(res.status).toBe(422);
  });

  it('PATCH /9999 -> 404', async () => {
    const res = await admin.patch('/api/staff/9999/active').send({ is_active: false });
    expect(res.status).toBe(404);
  });

  it('PATCH non-boolean body -> 400', async () => {
    const res = await admin.patch(`/api/staff/${createdId}/active`).send({ is_active: 'nope' });
    expect(res.status).toBe(400);
  });
});
