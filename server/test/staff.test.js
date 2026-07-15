import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';
import * as staffDb from '../src/db/staffUsers.js';
import { assertAdminRemains } from '../src/services/staff.service.js';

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
  it('returns the paginated shape: 3 seeded accounts, no password_hash key on any row, ordered by full name', async () => {
    const res = await admin.get('/api/staff?pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(100);
    expect(typeof res.body.total).toBe('number');
    expect(res.body.rows.length).toBeGreaterThanOrEqual(3);

    for (const row of res.body.rows) {
      expect(row.password_hash).toBeUndefined();
    }

    const names = res.body.rows.map((r) => r.full_name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    expect(names).toEqual(sorted);

    expect(res.body.rows.some((r) => r.username === 'admin')).toBe(true);
    expect(res.body.rows.some((r) => r.username === 'jcruz')).toBe(true);
    expect(res.body.rows.some((r) => r.username === 'rdela')).toBe(true);
  });

  it('?role= and ?is_active= filter, AND-combined; ?page=&pageSize= paginate; junk -> 400', async () => {
    const staffOnly = await admin.get('/api/staff?role=Staff');
    expect(staffOnly.status).toBe(200);
    expect(staffOnly.body.rows.every((r) => r.role === 'Staff')).toBe(true);

    const activeAdmins = await admin.get('/api/staff?role=Administrator&is_active=true');
    expect(activeAdmins.status).toBe(200);
    expect(activeAdmins.body.rows.every((r) => r.role === 'Administrator' && r.is_active === 1)).toBe(true);

    const badRole = await admin.get('/api/staff?role=SuperAdmin');
    expect(badRole.status).toBe(400);

    const badPage = await admin.get('/api/staff?page=0');
    expect(badPage.status).toBe(400);
  });

  it('?search= prefix-matches full_name and username, AND-combines with ?role=; misses return an empty page', async () => {
    const byName = await admin.get('/api/staff?search=Juan Cruz');
    expect(byName.status).toBe(200);
    expect(byName.body.rows.some((r) => r.username === 'jcruz')).toBe(true);
    expect(byName.body.rows.every((r) => r.full_name.toLowerCase().startsWith('juan cruz'))).toBe(true);

    const byUsername = await admin.get('/api/staff?search=jcruz');
    expect(byUsername.status).toBe(200);
    expect(byUsername.body.rows.some((r) => r.username === 'jcruz')).toBe(true);

    const combined = await admin.get('/api/staff?search=jcruz&role=Administrator');
    expect(combined.status).toBe(200);
    expect(combined.body.rows).toEqual([]);

    const miss = await admin.get('/api/staff?search=zzzNoSuchStafferzzz');
    expect(miss.status).toBe(200);
    expect(miss.body.rows).toEqual([]);
    expect(miss.body.total).toBe(0);
  });
});

// Set by the CRUD block below once it creates its test account, and read by
// the last-admin guard block further down — that account gets promoted to
// Administrator and reactivated mid-CRUD-block, so the guard block must
// account for it as a leftover active admin rather than assume a clean slate.
let crudCreatedId;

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
    crudCreatedId = createdId;
    createdIds.push(createdId);

    const freshAgent = request.agent(app);
    const loginRes = await freshAgent.post('/api/auth/login').send({ username, password: 'password1' });
    expect(loginRes.status).toBe(200);

    // BCRYPT_COST (staff.service.js/auth.service.js) is set to 10 but never
    // asserted against a real stored hash — read it back directly and parse
    // the bcrypt cost factor out of the $2a/b/y$<cost>$ prefix.
    const [[row]] = await pool.query('SELECT password_hash FROM Staff_Users WHERE staff_id = ?', [createdId]);
    const match = row.password_hash.match(/^\$2[aby]\$(\d+)\$/);
    expect(match).toBeTruthy();
    expect(parseInt(match[1], 10)).toBeGreaterThanOrEqual(10);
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

describe('last-admin guard', () => {
  // The guard's invariant ("at least one active Administrator remains") is
  // global across Staff_Users, and the seeded 'admin' account (staff_id 1)
  // is permanently active because every other suite logs in as it. These
  // tests never commit a change to that account: the DB-level test below
  // demotes it only inside a transaction it always rolls back, so no other
  // session — in this file or any concurrently-running suite — can ever
  // observe the change (InnoDB MVCC: uncommitted writes in one transaction
  // are invisible to every other connection's reads, and a rollback plus
  // connection release both undo it even if the test crashes mid-way).
  // The pure counting/boundary logic lives in staffAdminGuard.test.js,
  // fully deterministic and DB-free.
  const runTag = `${Date.now()}`.slice(-8);
  let soleAdminId;

  it('neutralizes the CRUD block\'s leftover admin (crudCreatedId was promoted to Administrator and reactivated there) so it does not silently pad the active-admin count', async () => {
    const demote = await admin.put(`/api/staff/${crudCreatedId}`).send({
      full_name: 'Test Staffer Updated', role: 'Staff',
    });
    expect(demote.status).toBe(200);
  });

  it('creates one admin account to run the guard scenario on', async () => {
    const a = await admin.post('/api/staff').send({
      username: `g${runTag}a`, password: 'password1', full_name: 'Guard Admin A', role: 'Administrator',
    });
    expect(a.status).toBe(201);
    soleAdminId = a.body.staff_id;
    createdIds.push(soleAdminId);
  });

  it('rejects reducing the last active Administrator to zero, driven on a transaction that is always rolled back', async () => {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      // Uncommitted for the lifetime of this transaction only — see the
      // block comment above for why that makes this safe under parallel
      // test execution.
      //
      // Demote every active Administrator except this test's own, rather than
      // just the seeded admin: the boundary is only observable when exactly
      // one active admin remains, and asserting that the seeded admin is the
      // only other one would be an exact-list assertion on global state —
      // banned here, and wrong the moment an earlier run dies before its
      // cleanup and leaves a stray admin behind. Making the precondition true
      // is deterministic; asserting it is a coin flip.
      await conn.query(
        "UPDATE Staff_Users SET role = 'Staff' WHERE role = 'Administrator' AND is_active = 1 AND staff_id <> ?",
        [soleAdminId],
      );

      const activeAdminIds = await staffDb.lockActiveAdminIds(conn);
      expect(activeAdminIds).toEqual([soleAdminId]);

      let caught;
      try {
        assertAdminRemains(activeAdminIds, soleAdminId, false);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeTruthy();
      expect(caught.status).toBe(422);
      expect(caught.message).toMatch(/active Administrator/i);
    } finally {
      await conn.rollback();
      conn.release();
    }
  });

  it('confirms the rollback left both the seeded admin and the test admin unchanged', async () => {
    const [[seeded]] = await pool.query('SELECT role FROM Staff_Users WHERE staff_id = 1');
    expect(seeded.role).toBe('Administrator');

    const [[created]] = await pool.query('SELECT role, is_active FROM Staff_Users WHERE staff_id = ?', [soleAdminId]);
    expect(created.role).toBe('Administrator');
    expect(created.is_active).toBe(1);
  });
});
