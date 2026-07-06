import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { asyncHandler } from '../src/middleware/asyncHandler.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { AppError } from '../src/shared/AppError.js';

function buildTestApp() {
  const app = express();

  app.get(
    '/teapot',
    asyncHandler(async () => {
      throw new AppError(418, 'teapot');
    })
  );

  app.get(
    '/boom',
    asyncHandler(async () => {
      throw new Error('secret SQL detail');
    })
  );

  app.use(errorHandler);
  return app;
}

describe('errorHandler', () => {
  it('maps AppError to its own status and message', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/teapot');
    expect(res.status).toBe(418);
    expect(res.body).toEqual({ error: 'teapot' });
  });

  it('maps unexpected errors to a generic 500 and never leaks the real message', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
    expect(res.text).not.toContain('secret');
  });
});
