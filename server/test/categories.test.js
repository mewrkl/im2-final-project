import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

let staffAgent;
let adminAgent;

beforeAll(async () => {
  staffAgent = request.agent(app);
  let res = await staffAgent.post('/api/auth/login').send({ username: 'jcruz', password: 'staff123' });
  expect(res.status).toBe(200);

  adminAgent = request.agent(app);
  res = await adminAgent.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  expect(res.status).toBe(200);
});

const createdIds = [];

afterAll(async () => {
  if (createdIds.length > 0) {
    await pool.query('DELETE FROM Equipment_Categories WHERE category_id IN (?)', [createdIds]);
  }
  await sessionStore.close();
  await pool.end();
});

describe('GET /api/categories', () => {
  it('401 without a session', async () => {
    const res = await request(app).get('/api/categories');
    expect(res.status).toBe(401);
  });

  it('200 as staff -> the 5 seeded categories, each with numeric unit_count, ordered by name', async () => {
    const res = await staffAgent.get('/api/categories');
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(5);

    const cameraBodies = res.body.find((c) => c.name === 'Camera Bodies');
    expect(cameraBodies).toBeTruthy();
    expect(typeof cameraBodies.unit_count).toBe('number');
    expect(cameraBodies.unit_count).toBeGreaterThanOrEqual(1);

    const names = res.body.map((c) => c.name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    expect(names).toEqual(sorted);
  });
});

describe('categories CRUD', () => {
  const runTag = `${Date.now()}`.slice(-8);
  const NAME = `Test Category ${runTag}`;

  let createdId;

  it('POST valid -> 201 + row; duplicate name -> 409', async () => {
    const res = await staffAgent.post('/api/categories').send({
      name: NAME,
      description: 'A temporary test category',
      default_daily_rate: 123.45,
    });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe(NAME);
    expect(res.body.unit_count === undefined || res.body.unit_count === 0).toBeTruthy();
    createdId = res.body.category_id;
    createdIds.push(createdId);

    const dup = await staffAgent.post('/api/categories').send({
      name: NAME,
      default_daily_rate: 10,
    });
    expect(dup.status).toBe(409);
    expect(dup.body).toEqual({ error: 'A category with this name already exists' });
  });

  it('missing name -> 400; negative default_daily_rate -> 400', async () => {
    const missingName = await staffAgent.post('/api/categories').send({ default_daily_rate: 10 });
    expect(missingName.status).toBe(400);

    const negativeRate = await staffAgent.post('/api/categories').send({
      name: `Another ${runTag}`,
      default_daily_rate: -5,
    });
    expect(negativeRate.status).toBe(400);
  });

  it('PUT updates name/rate -> 200; PUT /9999 -> 404', async () => {
    const updatedName = `${NAME} Updated`;
    const res = await staffAgent.put(`/api/categories/${createdId}`).send({
      name: updatedName,
      description: 'Updated description',
      default_daily_rate: 200,
    });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe(updatedName);
    expect(res.body.default_daily_rate).toBe('200.00');

    const notFound = await staffAgent.put('/api/categories/9999').send({
      name: `Nope ${runTag}`,
      default_daily_rate: 1,
    });
    expect(notFound.status).toBe(404);
  });

  it('DELETE as Staff -> 403', async () => {
    const res = await staffAgent.delete(`/api/categories/${createdId}`);
    expect(res.status).toBe(403);
  });

  it('DELETE a referenced category as admin -> friendly 409', async () => {
    // Category 1 (Camera Bodies) is referenced by seeded Inventory rows.
    const res = await adminAgent.delete('/api/categories/1');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/cannot be deleted/);
  });

  it('DELETE a fresh unreferenced category as admin -> 204 and it is gone from the list', async () => {
    const res = await adminAgent.delete(`/api/categories/${createdId}`);
    expect(res.status).toBe(204);
    // Already deleted -- don't let afterAll try to delete it again.
    createdIds.splice(createdIds.indexOf(createdId), 1);

    const list = await staffAgent.get('/api/categories');
    expect(list.body.some((c) => c.category_id === createdId)).toBe(false);
  });
});
