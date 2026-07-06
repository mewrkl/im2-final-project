import 'dotenv/config';
import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';
import { requireAuth } from '../src/middleware/requireAuth.js';
import { requireAdmin } from '../src/middleware/requireAdmin.js';
import errorHandler from '../src/middleware/errorHandler.js';

const ADMIN_BODY = {
  staff_id: 1,
  username: 'admin',
  full_name: 'Maria Santos',
  role: 'Administrator',
};

afterAll(async () => {
  await sessionStore.close();
  await pool.end();
});

describe('POST /api/auth/login', () => {
  it('logs in with admin/admin123: 200, exact body, no password_hash, cookie flags', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'admin123' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(ADMIN_BODY);
    expect(res.body.password_hash).toBeUndefined();

    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('Secure');
  });

  it('rejects missing username with 400', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ password: 'admin123' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
  });

  it('rejects missing password with 400', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
  });

  it('gives one byte-identical 401 body for wrong password, unknown username, and inactive user', async () => {
    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'wrong-password' });

    const unknownUsername = await request(app)
      .post('/api/auth/login')
      .send({ username: 'nobody', password: 'whatever' });

    const inactiveUser = await request(app)
      .post('/api/auth/login')
      .send({ username: 'rdela', password: 'staff123' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownUsername.status).toBe(401);
    expect(inactiveUser.status).toBe(401);

    const expectedBody = { error: 'Invalid username or password' };
    expect(wrongPassword.body).toEqual(expectedBody);
    expect(unknownUsername.body).toEqual(expectedBody);
    expect(inactiveUser.body).toEqual(expectedBody);
  });
});

describe('session round-trip', () => {
  it('agent login -> GET /api/auth/me returns the same user, and a sessions row exists', async () => {
    const agent = request.agent(app);

    const loginRes = await agent
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'admin123' });
    expect(loginRes.status).toBe(200);

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body).toEqual(ADMIN_BODY);

    const [rows] = await pool.query('SELECT COUNT(*) AS count FROM sessions');
    expect(rows[0].count).toBeGreaterThanOrEqual(1);
  });
});

describe('POST /api/auth/logout', () => {
  it('agent login -> logout 204 -> GET /api/auth/me 401', async () => {
    const agent = request.agent(app);

    await agent.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });

    const logoutRes = await agent.post('/api/auth/logout');
    expect(logoutRes.status).toBe(204);

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(401);
  });
});

describe('requireAuth / requireAdmin guards (standalone, DB-free)', () => {
  /** Throwaway express app with a fake session, one route per guard. */
  function buildGuardApp(sessionUser) {
    const guardApp = express();
    guardApp.use((req, res, next) => {
      req.session = sessionUser ? { user: sessionUser } : {};
      next();
    });
    guardApp.get('/auth-only', requireAuth, (req, res) => res.status(200).json({ ok: true }));
    guardApp.get('/admin-only', requireAdmin, (req, res) => res.status(200).json({ ok: true }));
    guardApp.use(errorHandler);
    return guardApp;
  }

  it('requireAuth: 401 with no session user', async () => {
    const res = await request(buildGuardApp()).get('/auth-only');
    expect(res.status).toBe(401);
  });

  it('requireAdmin: 403 when role is Staff', async () => {
    const res = await request(buildGuardApp({ role: 'Staff' })).get('/admin-only');
    expect(res.status).toBe(403);
  });

  it('requireAdmin: passes when role is Administrator', async () => {
    const res = await request(buildGuardApp({ role: 'Administrator' })).get('/admin-only');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });
});
