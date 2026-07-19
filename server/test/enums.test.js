import 'dotenv/config';
import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

// Literal copy of the 12 enum arrays (NOT imported from shared/enums.js) —
// intentional duplication so this test pins the byte-exact wire values.
// manualAvailabilityTargets, rentalSettlement, maintenanceStage and
// maintenanceCreateStatuses are derived business subsets, not DB ENUMs, but
// they ride the same payload — see shared/enums.js.
const EXPECTED_ENUMS = {
  availability: ['Available', 'Rented Out', 'Under Maintenance', 'Retired'],
  staffRole: ['Staff', 'Administrator'],
  rentalStatus: ['Active', 'Returned', 'Overdue'],
  returnCondition: ['Good', 'Damaged', 'Lost'],
  depositStatus: ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'],
  depositMethod: ['Cash', 'GCash'],
  uncoveredStatus: ['Outstanding', 'Paid', 'Written Off'],
  damageSeverity: ['Minor', 'Moderate', 'Severe', 'Total Loss'],
  maintenanceType: ['Preventive', 'Corrective', 'Cleaning', 'Calibration'],
  maintenanceStatus: [
    'Scheduled',
    'Diagnosing',
    'Awaiting Parts',
    'In Progress',
    'Testing',
    'Completed',
    'Cancelled',
  ],
  penaltyStatus: ['Pending', 'Resolved', 'Waived'],
  penaltyResolutionMethod: ['Deposit Deduction', 'Separate Payment'],
  manualAvailabilityTargets: ['Under Maintenance', 'Retired'],
  rentalSettlement: ['unsettled', 'balance_owed', 'completed'],
  maintenanceStage: ['Scheduled', 'Diagnosing', 'Awaiting Parts', 'In Progress', 'Testing', 'Completed'],
  maintenanceCreateStatuses: ['Scheduled', 'In Progress'],
};

describe('GET /api/enums', () => {
  afterAll(async () => {
    await sessionStore.close();
    await pool.end();
  });

  it('requires auth: 401 with no session', async () => {
    const res = await request(app).get('/api/enums');
    expect(res.status).toBe(401);
  });

  it('returns 200 with the exact ENUMS object for a logged-in agent', async () => {
    const agent = request.agent(app);
    await agent
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'admin123' });

    const res = await agent.get('/api/enums');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(EXPECTED_ENUMS);
  });
});
