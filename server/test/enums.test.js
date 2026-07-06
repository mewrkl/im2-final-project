import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';

// Literal copy of the 11 enum arrays (NOT imported from shared/enums.js) —
// intentional duplication so this test pins the byte-exact wire values.
const EXPECTED_ENUMS = {
  availability: ['Available', 'Rented Out', 'Under Maintenance', 'Retired'],
  staffRole: ['Staff', 'Administrator'],
  rentalStatus: ['Reserved', 'Active', 'Returned', 'Overdue', 'Cancelled'],
  returnCondition: ['Good', 'Damaged', 'Lost'],
  depositStatus: ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'],
  depositMethod: ['Cash', 'GCash'],
  damageSeverity: ['Minor', 'Moderate', 'Severe', 'Total Loss'],
  maintenanceType: ['Preventive', 'Corrective', 'Cleaning', 'Calibration'],
  maintenanceStatus: ['Scheduled', 'In Progress', 'Completed'],
  penaltyStatus: ['Pending', 'Resolved', 'Waived'],
  penaltyResolutionMethod: ['Deposit Deduction', 'Separate Payment'],
};

describe('GET /api/enums', () => {
  it('returns 200 with the exact ENUMS object', async () => {
    const res = await request(app).get('/api/enums');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(EXPECTED_ENUMS);
  });
});
