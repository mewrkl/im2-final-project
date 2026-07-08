import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';

// Prod-mode config is read at import time, so NODE_ENV and CLIENT_DIST must
// be set before app.js (and therefore config.js) is imported. Vitest isolates
// each test file's module registry, so this does not leak into other files.
process.env.NODE_ENV = 'production';
process.env.CLIENT_DIST = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'client-dist',
);

const { default: app } = await import('../src/app.js');
const { default: pool } = await import('../src/db/pool.js');
const { default: sessionStore } = await import('../src/shared/sessionStore.js');

afterAll(async () => {
  await sessionStore.close();
  await pool.end();
});

describe('production static serving + SPA fallback', () => {
  it('GET / serves the built index.html', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('prod-serve-fixture');
  });

  it('GET /rentals/123 (deep link) falls back to index.html', async () => {
    const res = await request(app).get('/rentals/123');
    expect(res.status).toBe(200);
    expect(res.text).toContain('prod-serve-fixture');
  });

  it('GET /api/definitely-not-a-route stays a JSON 404, not the SPA shell', async () => {
    const res = await request(app).get('/api/definitely-not-a-route');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/json/);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  it('POST /not-api is not caught by the GET-only SPA fallback', async () => {
    const res = await request(app).post('/not-api');
    expect(res.status).toBe(404);
    expect(res.text).not.toContain('prod-serve-fixture');
  });

  it('login in prod mode sets a cookie without Secure, and it authenticates a follow-up request', async () => {
    const agent = request.agent(app);

    const loginRes = await agent
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'admin123' });
    expect(loginRes.status).toBe(200);

    const cookie = loginRes.headers['set-cookie'][0];
    expect(cookie).not.toContain('Secure');

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
  });
});
