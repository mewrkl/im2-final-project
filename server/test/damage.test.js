import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

let agent;

// Dedicated Available units, inserted directly (not via the seed) so this
// file never touches the units rentals.test.js/maintenance.test.js checks
// out — vitest runs test files in parallel against the same live DB.
const UNIT_IDS = {};

const createdMaintenanceIds = [];
const createdAssessmentIds = [];
const checkoutRentalIds = [];

// Formats today + `offsetDays` as YYYY-MM-DD on the LOCAL calendar — must
// agree with the DB server's local clock (checkout compares it against
// MySQL's CURDATE(), a local-time function); building it on the UTC
// calendar instead runs a day behind local time for part of the day (the
// 00:00-08:00 window in the Philippines, UTC+8).
function isoDate(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

beforeAll(async () => {
  agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  expect(res.status).toBe(200);

  const names = [
    'nonspawn',
    'spawn',
    'rentedout',
    'lost',
    'stillout',
    'good',
    'lostwrongseverity',
    'totallossdamaged',
    'totallossspawn',
    'settled',
  ];
  for (const name of names) {
    const [result] = await pool.query(
      `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, deposit_amount, replacement_cost, acquired_date)
       VALUES (5, ?, 'Damage Test Unit', 'Test Brand', 100.00, 500.00, 2500.00, '2026-01-01')`,
      [`DAMAGE-TEST-${name}-${Date.now()}`]
    );
    UNIT_IDS[name] = result.insertId;
  }
});

afterAll(async () => {
  // Order matters: Maintenance_Logs/Damage_Assessments -> Late_Penalties/
  // Deposits/Rentals (cascades Rental_Items) -> Inventory. Every FK above
  // is RESTRICT, so the child rows must go first.
  if (createdMaintenanceIds.length > 0) {
    await pool.query('DELETE FROM Maintenance_Logs WHERE maintenance_id IN (?)', [createdMaintenanceIds]);
  }
  if (createdAssessmentIds.length > 0) {
    await pool.query('DELETE FROM Damage_Assessments WHERE assessment_id IN (?)', [createdAssessmentIds]);
  }
  if (checkoutRentalIds.length > 0) {
    await pool.query('DELETE FROM Late_Penalties WHERE rental_id IN (?)', [checkoutRentalIds]);
    await pool.query('DELETE FROM Deposits WHERE rental_id IN (?)', [checkoutRentalIds]);
    await pool.query('DELETE FROM Rentals WHERE rental_id IN (?)', [checkoutRentalIds]);
  }
  await pool.query('DELETE FROM Inventory WHERE inventory_id IN (?)', [Object.values(UNIT_IDS)]);
  await sessionStore.close();
  await pool.end();
});

/** Checks out one fresh unit as the logged-in agent; tracks the rental for afterAll cleanup. */
async function checkoutFresh(inventoryId, offsetDays = 3) {
  const res = await agent.post('/api/rentals').send({
    customer_id: 1,
    items: [{ inventory_id: inventoryId }],
    expected_return_date: isoDate(offsetDays),
    deposit_method: 'Cash',
  });
  expect(res.status).toBe(201);
  checkoutRentalIds.push(res.body.rental_id);
  return res.body;
}

async function returnLine(rentalId, rentalItemId, returnCondition) {
  const res = await agent
    .post(`/api/rentals/${rentalId}/return`)
    .send({ items: [{ rental_item_id: rentalItemId, return_condition: returnCondition }] });
  expect(res.status).toBe(200);
  return res.body;
}

/** Checks out + immediately returns a fresh unit under the given condition. Returns the new rental_item_id. */
async function freshReturnedLine(unitKey, returnCondition) {
  const checkout = await checkoutFresh(UNIT_IDS[unitKey]);
  const [lineRows] = await pool.query('SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?', [
    checkout.rental_id,
  ]);
  const rentalItemId = lineRows[0].rental_item_id;
  await returnLine(checkout.rental_id, rentalItemId, returnCondition);
  return { rentalId: checkout.rental_id, rentalItemId };
}

async function unitAvailability(inventoryId) {
  const [rows] = await pool.query('SELECT availability FROM Inventory WHERE inventory_id = ?', [inventoryId]);
  return rows[0]?.availability;
}

/** The 1:1 deposit created by this rental's checkout. */
async function depositIdFor(rentalId) {
  const [rows] = await pool.query('SELECT deposit_id FROM Deposits WHERE rental_id = ?', [rentalId]);
  return rows[0].deposit_id;
}

describe('damage endpoints require auth', () => {
  it('401 without a session on all three endpoint shapes', async () => {
    const noSession = request(app);
    const results = await Promise.all([
      noSession.get('/api/damage'),
      noSession.get('/api/damage/1'),
      noSession
        .post('/api/damage')
        .send({ rental_item_id: 6, severity: 'Minor', description: 'unauthenticated attempt' }),
    ]);
    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });
});

describe('POST /api/damage', () => {
  it('non-spawn on a fresh returned-Damaged line -> 201; assessed_by = session staff, defaults applied, availability unchanged', async () => {
    const { rentalItemId } = await freshReturnedLine('nonspawn', 'Damaged');

    const res = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Minor',
      description: 'Small scratch on the barrel',
    });

    expect(res.status).toBe(201);
    createdAssessmentIds.push(res.body.assessment_id);
    expect(res.body.assessed_by).toBe(1); // admin's session staff_id
    expect(res.body.repair_cost).toBe('0.00');
    expect(res.body.charge_to_customer).toBe('0.00');
    expect(res.body.maintenance_id).toBeNull();
    expect(await unitAvailability(UNIT_IDS.nonspawn)).toBe('Available');
  });

  it('spawn on a fresh returned-Damaged line (unit Available) -> 201; assessment + Corrective log linked + unit Under Maintenance', async () => {
    const { rentalItemId } = await freshReturnedLine('spawn', 'Damaged');

    const res = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Severe',
      description: 'Cracked housing, needs part replacement',
      repair_cost: 1200,
      charge_to_customer: 600,
      spawnMaintenance: true,
    });

    expect(res.status).toBe(201);
    createdAssessmentIds.push(res.body.assessment_id);
    expect(res.body.maintenance_id).toBeTruthy();
    createdMaintenanceIds.push(res.body.maintenance_id);
    expect(res.body.maintenance_status).toBe('Scheduled');
    expect(await unitAvailability(UNIT_IDS.spawn)).toBe('Under Maintenance');

    const [logRows] = await pool.query(
      'SELECT maintenance_type, status, cost, assessment_id FROM Maintenance_Logs WHERE maintenance_id = ?',
      [res.body.maintenance_id]
    );
    expect(logRows[0].maintenance_type).toBe('Corrective');
    expect(logRows[0].status).toBe('Scheduled');
    expect(logRows[0].cost).toBe('1200.00');
    expect(logRows[0].assessment_id).toBe(res.body.assessment_id);
  });

  it('atomicity: spawn on a Rented Out unit -> 409, nothing written (unit was re-rented before the damage was recorded)', async () => {
    const { rentalItemId } = await freshReturnedLine('rentedout', 'Damaged');
    await checkoutFresh(UNIT_IDS.rentedout); // re-rent the same unit
    expect(await unitAvailability(UNIT_IDS.rentedout)).toBe('Rented Out');

    const [before] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [
      rentalItemId,
    ]);

    const res = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Minor',
      description: 'Attempted spawn while re-rented',
      spawnMaintenance: true,
    });
    expect(res.status).toBe(409);

    const [after] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [
      rentalItemId,
    ]);
    expect(after[0].n).toBe(before[0].n);
    expect(await unitAvailability(UNIT_IDS.rentedout)).toBe('Rented Out');
  });

  it('a line still out (returned_at NULL) -> 409', async () => {
    const checkout = await checkoutFresh(UNIT_IDS.stillout);
    const [lineRows] = await pool.query('SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?', [
      checkout.rental_id,
    ]);

    const res = await agent
      .post('/api/damage')
      .send({ rental_item_id: lineRows[0].rental_item_id, severity: 'Minor', description: 'Still out' });
    expect(res.status).toBe(409);
  });

  it('a returned-Good line -> 409', async () => {
    const { rentalItemId } = await freshReturnedLine('good', 'Good');

    const res = await agent
      .post('/api/damage')
      .send({ rental_item_id: rentalItemId, severity: 'Minor', description: 'Contradicts Good return' });
    expect(res.status).toBe(409);
  });

  it('duplicate: a second assessment on the same line -> 409 (seed line 6 already has assessment 1)', async () => {
    const res = await agent
      .post('/api/damage')
      .send({ rental_item_id: 6, severity: 'Minor', description: 'Second attempt on the same line' });
    expect(res.status).toBe(409);
  });

  it('Lost line (unit Retired): spawn -> 409 nothing written; non-spawn -> 201, unit stays Retired', async () => {
    const { rentalItemId } = await freshReturnedLine('lost', 'Lost');
    expect(await unitAvailability(UNIT_IDS.lost)).toBe('Retired');

    const spawnAttempt = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Total Loss',
      description: 'Unit lost by customer',
      spawnMaintenance: true,
    });
    expect(spawnAttempt.status).toBe(409);

    const [rows] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [
      rentalItemId,
    ]);
    expect(rows[0].n).toBe(0);

    const nonSpawn = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Total Loss',
      description: 'Unit lost by customer',
      charge_to_customer: 5000,
    });
    expect(nonSpawn.status).toBe(201);
    createdAssessmentIds.push(nonSpawn.body.assessment_id);
    expect(nonSpawn.body.maintenance_id).toBeNull();
    expect(await unitAvailability(UNIT_IDS.lost)).toBe('Retired');
  });

  it("a Lost line assessed anything but 'Total Loss' -> 422, nothing written", async () => {
    const { rentalItemId } = await freshReturnedLine('lostwrongseverity', 'Lost');

    const res = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Minor',
      description: 'A unit that never came back cannot be a minor problem',
      charge_to_customer: 100,
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/Total Loss/);

    const [rows] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [
      rentalItemId,
    ]);
    expect(rows[0].n).toBe(0);
  });

  it("a Damaged line assessed 'Total Loss' retires the unit — beyond repair never goes back on the shelf", async () => {
    // The converse of the rule above: an item CAN come back and still be
    // written off. Before this rule such a unit went straight to Available.
    const { rentalItemId } = await freshReturnedLine('totallossdamaged', 'Damaged');
    expect(await unitAvailability(UNIT_IDS.totallossdamaged)).toBe('Available');

    const res = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Total Loss',
      description: 'Water damage through the mount; beyond economical repair',
      charge_to_customer: 2500,
    });
    expect(res.status).toBe(201);
    createdAssessmentIds.push(res.body.assessment_id);
    expect(await unitAvailability(UNIT_IDS.totallossdamaged)).toBe('Retired');
  });

  it("'Total Loss' + spawnMaintenance -> 409, and the unit is not retired by the rejected call", async () => {
    const { rentalItemId } = await freshReturnedLine('totallossspawn', 'Damaged');

    const res = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Total Loss',
      description: 'Written off, so there is nothing to repair',
      spawnMaintenance: true,
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/written off, not repaired/i);

    // Atomicity: the whole transaction rolled back, so the retire never landed.
    expect(await unitAvailability(UNIT_IDS.totallossspawn)).toBe('Available');
    const [rows] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [
      rentalItemId,
    ]);
    expect(rows[0].n).toBe(0);
  });

  it('an assessment on a rental whose deposit is already settled -> 409, nothing written', async () => {
    // The shortfall is snapshotted at resolution, so a charge arriving after
    // it could never reach the refund or the balance owed.
    const { rentalId, rentalItemId } = await freshReturnedLine('settled', 'Damaged');

    // The widened unassessed-chargeable-line gate (deposits.service.js) now
    // blocks resolution of a Damaged line with no assessment on file, so this
    // line has to be priced (at 0 charge, so Full Refund itself is not
    // blocked by the separate "charges must be honoured" rule) before the
    // deposit can be resolved at all.
    const firstAssessment = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Minor',
      description: 'Priced at checkout-side inspection, no charge to the customer',
      charge_to_customer: 0,
    });
    expect(firstAssessment.status).toBe(201);
    createdAssessmentIds.push(firstAssessment.body.assessment_id);

    const resolve = await agent
      .post(`/api/deposits/${(await depositIdFor(rentalId))}/resolve`)
      .send({ status: 'Full Refund', method: 'Cash' });
    expect(resolve.status).toBe(200);

    const res = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Minor',
      description: 'Scuff noticed after the money was already handed back',
      charge_to_customer: 250,
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already settled/i);

    const [rows] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [
      rentalItemId,
    ]);
    expect(rows[0].n).toBe(1);
  });

  describe('validation', () => {
    it('unknown rental_item_id -> 404', async () => {
      const res = await agent
        .post('/api/damage')
        .send({ rental_item_id: 999999, severity: 'Minor', description: 'Unknown line' });
      expect(res.status).toBe(404);
    });

    it('junk severity -> 422', async () => {
      const res = await agent
        .post('/api/damage')
        .send({ rental_item_id: 6, severity: 'Bogus', description: 'Bad severity' });
      expect(res.status).toBe(422);
    });

    it('negative repair_cost -> 422', async () => {
      const res = await agent
        .post('/api/damage')
        .send({ rental_item_id: 6, severity: 'Minor', description: 'Bad repair cost', repair_cost: -5 });
      expect(res.status).toBe(422);
    });

    it('negative charge_to_customer -> 422', async () => {
      const res = await agent
        .post('/api/damage')
        .send({ rental_item_id: 6, severity: 'Minor', description: 'Bad charge', charge_to_customer: -1 });
      expect(res.status).toBe(422);
    });

    it('missing description -> 422', async () => {
      const res = await agent.post('/api/damage').send({ rental_item_id: 6, severity: 'Minor' });
      expect(res.status).toBe(422);
    });

    it('over-MONEY_MAX repair_cost -> 422, nothing written', async () => {
      const [before] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [6]);

      const res = await agent
        .post('/api/damage')
        .send({ rental_item_id: 6, severity: 'Minor', description: 'Repair cost past DECIMAL(10,2)', repair_cost: 100000000 });
      expect(res.status).toBe(422);

      const [after] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [6]);
      expect(after[0].n).toBe(before[0].n);
    });
  });
});

describe('GET /api/damage', () => {
  it('GET /api/damage/1 -> seed assessment with maintenance_id 1 and unit serial; GET ?rental_item=6 -> same row; ?rental_item=junk -> 422', async () => {
    const byId = await agent.get('/api/damage/1');
    expect(byId.status).toBe(200);
    expect(byId.body.maintenance_id).toBe(1);
    expect(byId.body.serial_number).toBe('MF055-011');

    const byLine = await agent.get('/api/damage?rental_item=6');
    expect(byLine.status).toBe(200);
    expect(byLine.body.some((row) => row.assessment_id === 1)).toBe(true);

    const junk = await agent.get('/api/damage?rental_item=junk');
    expect(junk.status).toBe(422);
  });

  it('a repeated ?rental_item= query param (arrives as an array) -> 422', async () => {
    const res = await agent.get('/api/damage?rental_item=6&rental_item=7');
    expect(res.status).toBe(422);
  });

  it('unknown assessment id -> 404', async () => {
    const res = await agent.get('/api/damage/999999');
    expect(res.status).toBe(404);
  });
});
