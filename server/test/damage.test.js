import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import sessionStore from '../src/shared/sessionStore.js';

let agent;
let staff;

// Dedicated Available units, inserted directly (not via the seed) so this
// file never touches the units rentals.test.js/maintenance.test.js checks
// out — vitest runs test files in parallel against the same live DB.
const UNIT_IDS = {};

// replacement_cost per unit (ADR-0019). Most units share the plain
// 2500.00 used before this slice; a few need a specific figure for their test:
// `unpriced` (0 -> manual charge required), `roundcost` (a figure that does
// NOT divide evenly by any tier, to prove 2dp rounding).
const UNIT_COSTS = {
  nonspawn: 2500,
  spawn: 2500,
  spawntype: 2500,
  rentedout: 2500,
  lost: 2500,
  stillout: 2500,
  good: 2500,
  lostwrongseverity: 2500,
  totallossdamaged: 2500,
  totallossspawn: 2500,
  settled: 2500,
  moderate: 2500,
  strayfield: 2500,
  staffoverride: 2500,
  adminoverride: 2500,
  e2e: 2500,
  roundcost: 10.01,
  unpriced: 0,
  // Void (ADR-0031) — one unit per case, same isolation rule as above.
  voidmoney: 2500,
  voidreassess: 2500,
  voidgate: 2500,
  voidtotalloss: 2500,
  voidspawn: 2500,
  voidsettled: 2500,
  voidstaff: 2500,
  voidtwice: 2500,
  voidnoreason: 2500,
};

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

  // Staff session (role gate: only an Administrator may send charge_override).
  staff = request.agent(app);
  const staffRes = await staff.post('/api/auth/login').send({ username: 'jcruz', password: 'staff123' });
  expect(staffRes.status).toBe(200);

  for (const [name, cost] of Object.entries(UNIT_COSTS)) {
    const [result] = await pool.query(
      `INSERT INTO Inventory (category_id, serial_number, model, brand, daily_rate, replacement_cost, acquired_date)
       VALUES (5, ?, 'Damage Test Unit', 'Test Brand', 100.00, ?, '2026-01-01')`,
      [`DAMAGE-TEST-${name}-${Date.now()}`, cost]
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
    // Computed, not defaulted: Minor is 10% of this unit's 2500.00
    // replacement_cost (ADR-0019) — no charge_to_customer was sent.
    expect(res.body.charge_to_customer).toBe('250.00');
    expect(res.body.maintenance_id).toBeNull();
    expect(await unitAvailability(UNIT_IDS.nonspawn)).toBe('Available');
  });

  it('spawn on a fresh returned-Damaged line (unit Available) -> 201; assessment + Corrective log linked + unit Under Maintenance', async () => {
    const { rentalItemId } = await freshReturnedLine('spawn', 'Damaged');

    // No charge_to_customer — this unit is priced, so sending it would 422
    // (covered separately below); the charge computes to Severe's 60% of
    // 2500.00 on its own.
    const res = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Severe',
      description: 'Cracked housing, needs part replacement',
      repair_cost: 1200,
      spawnMaintenance: true,
    });

    expect(res.status).toBe(201);
    createdAssessmentIds.push(res.body.assessment_id);
    expect(res.body.charge_to_customer).toBe('1500.00');
    expect(res.body.maintenance_id).toBeTruthy();
    createdMaintenanceIds.push(res.body.maintenance_id);
    expect(res.body.maintenance_status).toBe('Scheduled');
    expect(await unitAvailability(UNIT_IDS.spawn)).toBe('Under Maintenance');

    const [logRows] = await pool.query(
      'SELECT maintenance_type, status, estimated_cost, actual_cost, assessment_id FROM Maintenance_Logs WHERE maintenance_id = ?',
      [res.body.maintenance_id]
    );
    // No maintenance_type sent, so it falls back to Corrective — the default
    // that keeps every pre-existing caller working unchanged.
    expect(logRows[0].maintenance_type).toBe('Corrective');
    expect(logRows[0].status).toBe('Scheduled');
    // The spawn estimate is DECOUPLED from repair_cost: even though this request
    // still carries repair_cost (the API accepts it), the spawned log opens
    // "awaiting quote" (NULL), not seeded from it — the repair estimate is set
    // later on the Maintenance page, and the bill is recorded on completion.
    expect(logRows[0].estimated_cost).toBeNull();
    expect(logRows[0].actual_cost).toBeNull();
    expect(logRows[0].assessment_id).toBe(res.body.assessment_id);

    // The spawned log opens its history like any other, attributed to the
    // assessor — this path writes the log directly rather than through
    // maintenance.service, so it has to remember the event on its own.
    const [eventRows] = await pool.query(
      'SELECT from_stage, to_stage, recorded_by FROM Maintenance_Events WHERE maintenance_id = ?',
      [res.body.maintenance_id]
    );
    expect(eventRows).toHaveLength(1);
    expect(eventRows[0].from_stage).toBeNull();
    expect(eventRows[0].to_stage).toBe('Scheduled');
    expect(eventRows[0].recorded_by).toBeTruthy();
  });

  it('spawn honours the chosen maintenance type, and refuses one that is not a type', async () => {
    const { rentalItemId } = await freshReturnedLine('spawntype', 'Damaged');

    const bad = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Minor',
      description: 'Lens barrel gritty after a sandy shoot',
      spawnMaintenance: true,
      maintenance_type: 'Exorcism',
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toMatch(/maintenance_type/i);

    // A gritty lens needs cleaning, not a repair — the whole point of letting
    // the assessor choose instead of filing everything as Corrective.
    const res = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Minor',
      description: 'Lens barrel gritty after a sandy shoot',
      spawnMaintenance: true,
      maintenance_type: 'Cleaning',
    });
    expect(res.status).toBe(201);
    createdAssessmentIds.push(res.body.assessment_id);
    createdMaintenanceIds.push(res.body.maintenance_id);

    const [logRows] = await pool.query('SELECT maintenance_type FROM Maintenance_Logs WHERE maintenance_id = ?', [
      res.body.maintenance_id,
    ]);
    expect(logRows[0].maintenance_type).toBe('Cleaning');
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

    // No charge_to_customer — Total Loss computes to this unit's full
    // 2500.00 replacement_cost (the 100% tier) on its own.
    const nonSpawn = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Total Loss',
      description: 'Unit lost by customer',
    });
    expect(nonSpawn.status).toBe(201);
    createdAssessmentIds.push(nonSpawn.body.assessment_id);
    expect(nonSpawn.body.charge_to_customer).toBe('2500.00');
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
    });
    expect(res.status).toBe(201);
    createdAssessmentIds.push(res.body.assessment_id);
    expect(res.body.charge_to_customer).toBe('2500.00');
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
    // line has to be priced before the deposit can be resolved at all. This
    // unit is priced (replacement_cost 2500.00), so the charge computes
    // automatically (Minor -> 250.00, ADR-0019) — no charge_to_customer to
    // send, and it is no longer 0, so the deposit resolves as a Partial
    // Refund rather than a Full Refund (which would refuse to honour a
    // nonzero charge).
    const firstAssessment = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Minor',
      description: 'Priced at checkout-side inspection',
    });
    expect(firstAssessment.status).toBe(201);
    createdAssessmentIds.push(firstAssessment.body.assessment_id);
    expect(firstAssessment.body.charge_to_customer).toBe('250.00');

    const resolve = await agent
      .post(`/api/deposits/${(await depositIdFor(rentalId))}/resolve`)
      .send({ status: 'Partial Refund', refund_amount: 100, refund_method: 'Cash' });
    expect(resolve.status).toBe(200);

    const res = await agent.post('/api/damage').send({
      rental_item_id: rentalItemId,
      severity: 'Minor',
      description: 'Scuff noticed after the money was already handed back',
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already settled/i);

    const [rows] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [
      rentalItemId,
    ]);
    expect(rows[0].n).toBe(1);
  });

  describe('computed damage/loss charge (ADR-0019)', () => {
    it('Moderate tier: exact 30% of a 2500.00 replacement cost -> 750.00', async () => {
      const { rentalItemId } = await freshReturnedLine('moderate', 'Damaged');

      const res = await agent.post('/api/damage').send({
        rental_item_id: rentalItemId,
        severity: 'Moderate',
        description: 'Bent mount, still usable but weakened',
      });
      expect(res.status).toBe(201);
      createdAssessmentIds.push(res.body.assessment_id);
      expect(res.body.charge_to_customer).toBe('750.00');
    });

    it('rounds to 2dp on a cost that does not divide evenly: Severe 60% of 10.01 -> 6.01, not 6.006 or 6.00', async () => {
      const { rentalItemId } = await freshReturnedLine('roundcost', 'Damaged');

      const res = await agent.post('/api/damage').send({
        rental_item_id: rentalItemId,
        severity: 'Severe',
        description: 'Rounding check on a replacement cost that does not divide evenly',
      });
      expect(res.status).toBe(201);
      createdAssessmentIds.push(res.body.assessment_id);
      expect(res.body.charge_to_customer).toBe('6.01');
    });

    it('charge_to_customer sent on a priced unit -> 422, nothing written (the charge is computed, not accepted)', async () => {
      const { rentalItemId } = await freshReturnedLine('strayfield', 'Damaged');

      const res = await agent.post('/api/damage').send({
        rental_item_id: rentalItemId,
        severity: 'Minor',
        description: 'Attempt to override the computed charge as a plain field',
        charge_to_customer: 1,
      });
      expect(res.status).toBe(422);
      expect(res.body.error).toMatch(/charge_to_customer must not be supplied/i);

      const [rows] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [
        rentalItemId,
      ]);
      expect(rows[0].n).toBe(0);
    });

    it('Staff sending charge_override on a priced unit -> 400, nothing written', async () => {
      const { rentalItemId } = await freshReturnedLine('staffoverride', 'Damaged');

      const res = await staff.post('/api/damage').send({
        rental_item_id: rentalItemId,
        severity: 'Minor',
        description: 'Staff attempts an override',
        charge_override: 1,
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/administrator/i);

      const [rows] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [
        rentalItemId,
      ]);
      expect(rows[0].n).toBe(0);
    });

    it('Administrator charge_override on a priced unit -> 201, stored in place of the computed figure', async () => {
      const { rentalItemId } = await freshReturnedLine('adminoverride', 'Damaged');

      // Computed Minor charge would be 250.00 (10% of 2500.00); the override
      // replaces it with a deliberately different figure to prove it actually
      // took effect rather than the computed value slipping through.
      const res = await agent.post('/api/damage').send({
        rental_item_id: rentalItemId,
        severity: 'Minor',
        description: 'Admin overrides the computed charge',
        charge_override: 999.99,
      });
      expect(res.status).toBe(201);
      createdAssessmentIds.push(res.body.assessment_id);
      expect(res.body.charge_to_customer).toBe('999.99');
    });

    it('unpriced unit (replacement_cost 0.00): charge_to_customer is required -> 422 if absent, 201 if supplied', async () => {
      const { rentalItemId } = await freshReturnedLine('unpriced', 'Damaged');

      const missing = await agent.post('/api/damage').send({
        rental_item_id: rentalItemId,
        severity: 'Minor',
        description: 'No replacement cost on file, no manual charge either',
      });
      expect(missing.status).toBe(422);
      expect(missing.body.error).toMatch(/charge_to_customer is required/i);

      const [rows] = await pool.query('SELECT COUNT(*) AS n FROM Damage_Assessments WHERE rental_item_id = ?', [
        rentalItemId,
      ]);
      expect(rows[0].n).toBe(0);

      const supplied = await agent.post('/api/damage').send({
        rental_item_id: rentalItemId,
        severity: 'Minor',
        description: 'No replacement cost on file, priced manually instead',
        charge_to_customer: 80,
      });
      expect(supplied.status).toBe(201);
      createdAssessmentIds.push(supplied.body.assessment_id);
      expect(supplied.body.charge_to_customer).toBe('80.00');
    });

    it('charge_override on an unpriced unit -> 422 (nothing to override)', async () => {
      const checkout = await checkoutFresh(UNIT_IDS.unpriced);
      const [lineRows] = await pool.query('SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?', [
        checkout.rental_id,
      ]);
      await returnLine(checkout.rental_id, lineRows[0].rental_item_id, 'Damaged');

      const res = await agent.post('/api/damage').send({
        rental_item_id: lineRows[0].rental_item_id,
        severity: 'Minor',
        description: 'Override attempted where there is nothing computed to override',
        charge_override: 50,
      });
      expect(res.status).toBe(422);
      expect(res.body.error).toMatch(/not applicable to an unpriced unit/i);
    });

    it('deposit settlement nets a computed damage charge correctly end to end', async () => {
      const { rentalId, rentalItemId } = await freshReturnedLine('e2e', 'Damaged');

      const assess = await agent.post('/api/damage').send({
        rental_item_id: rentalItemId,
        severity: 'Moderate',
        description: 'End-to-end computed-charge settlement check',
      });
      expect(assess.status).toBe(201);
      createdAssessmentIds.push(assess.body.assessment_id);
      expect(assess.body.charge_to_customer).toBe('750.00'); // 30% of 2500.00

      const depositId = await depositIdFor(rentalId);
      const suggestion = await agent.get(`/api/deposits/${depositId}/suggestion`);
      expect(suggestion.status).toBe(200);
      expect(suggestion.body.damage_charges).toBe('750.00');
      // Deposit is 500.00, less than the 750.00 charge — fully absorbed, and
      // 250.00 is left uncovered.
      expect(suggestion.body.suggested_refund).toBe('0.00');
      expect(suggestion.body.uncovered).toBe('250.00');

      const resolve = await agent.post(`/api/deposits/${depositId}/resolve`).send({ status: 'Forfeited' });
      expect(resolve.status).toBe(200);
      expect(resolve.body.uncovered_amount).toBe('250.00');
    });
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

describe('POST /api/damage/:id/void', () => {
  /** Files a Minor assessment on a fresh Damaged line and tracks it for cleanup. */
  async function assessedLine(unitKey, extra = {}) {
    const { rentalId, rentalItemId } = await freshReturnedLine(unitKey, 'Damaged');
    const res = await agent
      .post('/api/damage')
      .send({ rental_item_id: rentalItemId, severity: 'Minor', description: 'scuffed body', ...extra });
    expect(res.status).toBe(201);
    createdAssessmentIds.push(res.body.assessment_id);
    if (res.body.maintenance_id) createdMaintenanceIds.push(res.body.maintenance_id);
    return { rentalId, rentalItemId, assessment: res.body };
  }

  it('the charge leaves the deposit arithmetic — the whole point of the feature', async () => {
    // If this passes and nothing else does, the feature is still safe. If it
    // FAILS, a voided charge is silently still being deducted from a refund.
    const { rentalId, assessment } = await assessedLine('voidmoney');
    const depositId = await depositIdFor(rentalId);

    const before = await agent.get(`/api/deposits/${depositId}/suggestion`);
    expect(before.status).toBe(200);
    const chargeBefore = Number(before.body.damage_charges);
    const refundBefore = Number(before.body.suggested_refund);
    expect(chargeBefore).toBeGreaterThan(0);

    const res = await agent
      .post(`/api/damage/${assessment.assessment_id}/void`)
      .send({ void_reason: 'Filed against the wrong line.' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('Voided');
    expect(res.body.void_reason).toBe('Filed against the wrong line.');
    expect(res.body.voided_by_name).toBe('Maria Santos');
    // The original figures survive — voided, not erased.
    expect(Number(res.body.charge_to_customer)).toBe(chargeBefore);

    const after = await agent.get(`/api/deposits/${depositId}/suggestion`);
    expect(Number(after.body.damage_charges)).toBe(0);
    expect(Number(after.body.suggested_refund)).toBe(refundBefore + chargeBefore);
  });

  it('the line becomes assessable again — otherwise voiding is a dead end', async () => {
    const { rentalItemId, assessment } = await assessedLine('voidreassess');

    const blocked = await agent
      .post('/api/damage')
      .send({ rental_item_id: rentalItemId, severity: 'Moderate', description: 'second try' });
    expect(blocked.status).toBe(409);

    const voided = await agent
      .post(`/api/damage/${assessment.assessment_id}/void`)
      .send({ void_reason: 'Severity was wrong.' });
    expect(voided.status).toBe(200);

    const redo = await agent
      .post('/api/damage')
      .send({ rental_item_id: rentalItemId, severity: 'Moderate', description: 'corrected severity' });
    expect(redo.status).toBe(201);
    createdAssessmentIds.push(redo.body.assessment_id);
    expect(redo.body.severity).toBe('Moderate');
  });

  it('a voided line re-blocks deposit resolution until it is re-assessed (ADR-0016)', async () => {
    // The safety property that makes the void shippable: you cannot void your
    // way into settling a deposit with an uncharged Damaged line.
    const { rentalId, rentalItemId, assessment } = await assessedLine('voidgate');
    const depositId = await depositIdFor(rentalId);

    await agent.post(`/api/damage/${assessment.assessment_id}/void`).send({ void_reason: 'Wrong unit.' });

    const blocked = await agent
      .post(`/api/deposits/${depositId}/resolve`)
      .send({ status: 'Full Refund', refund_method: 'Cash' });
    expect(blocked.status).toBe(422);

    const redo = await agent
      .post('/api/damage')
      .send({ rental_item_id: rentalItemId, severity: 'Minor', description: 'refiled' });
    expect(redo.status).toBe(201);
    createdAssessmentIds.push(redo.body.assessment_id);

    const ok = await agent
      .post(`/api/deposits/${depositId}/resolve`)
      .send({ status: 'Partial Refund', refund_amount: '100.00', refund_method: 'Cash' });
    expect(ok.status).toBe(200);
  });

  it('a Staff session cannot void -> 403, and the row stays Active', async () => {
    const { assessment } = await assessedLine('voidstaff');
    const res = await staff.post(`/api/damage/${assessment.assessment_id}/void`).send({ void_reason: 'not my call' });
    expect(res.status).toBe(403);

    const check = await agent.get(`/api/damage/${assessment.assessment_id}`);
    expect(check.body.status).toBe('Active');
  });

  it('no reason -> 422, and the row stays Active', async () => {
    const { assessment } = await assessedLine('voidnoreason');
    const res = await agent.post(`/api/damage/${assessment.assessment_id}/void`).send({});
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/void_reason/);

    const check = await agent.get(`/api/damage/${assessment.assessment_id}`);
    expect(check.body.status).toBe('Active');
  });

  it('voiding twice -> 409', async () => {
    const { assessment } = await assessedLine('voidtwice');
    const first = await agent.post(`/api/damage/${assessment.assessment_id}/void`).send({ void_reason: 'once' });
    expect(first.status).toBe(200);
    const second = await agent.post(`/api/damage/${assessment.assessment_id}/void`).send({ void_reason: 'twice' });
    expect(second.status).toBe(409);
    expect(second.body.error).toMatch(/already been voided/i);
  });

  it('a settled deposit closes the window -> 409', async () => {
    const { rentalId, assessment } = await assessedLine('voidsettled');
    const depositId = await depositIdFor(rentalId);
    const resolved = await agent
      .post(`/api/deposits/${depositId}/resolve`)
      .send({ status: 'Partial Refund', refund_amount: '100.00', refund_method: 'Cash' });
    expect(resolved.status).toBe(200);

    const res = await agent.post(`/api/damage/${assessment.assessment_id}/void`).send({ void_reason: 'too late' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already settled/i);
  });

  it('a total-loss assessment cannot be voided -> 409 (it retired the unit)', async () => {
    const { rentalItemId } = await freshReturnedLine('voidtotalloss', 'Damaged');
    const created = await agent
      .post('/api/damage')
      .send({ rental_item_id: rentalItemId, severity: 'Total Loss', description: 'beyond repair' });
    expect(created.status).toBe(201);
    createdAssessmentIds.push(created.body.assessment_id);
    expect(await unitAvailability(UNIT_IDS.voidtotalloss)).toBe('Retired');

    const res = await agent.post(`/api/damage/${created.body.assessment_id}/void`).send({ void_reason: 'mistake' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/retire/i);
    // The refusal is the point: the unit must not be left dead with nothing on file.
    expect(await unitAvailability(UNIT_IDS.voidtotalloss)).toBe('Retired');
  });

  it('an open spawned maintenance log blocks the void -> 409, naming the log', async () => {
    const { assessment } = await assessedLine('voidspawn', { spawnMaintenance: true });
    expect(assessment.maintenance_id).toBeTruthy();

    const blocked = await agent
      .post(`/api/damage/${assessment.assessment_id}/void`)
      .send({ void_reason: 'wrong call' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toContain(`#${assessment.maintenance_id}`);

    // Cancelling the log through its own path (which demands a reason and
    // writes an event) then unblocks the void — the ordering the 409 asks for.
    const cancelled = await agent
      .patch(`/api/maintenance/${assessment.maintenance_id}/status`)
      .send({ status: 'Cancelled', note: 'assessment is being withdrawn' });
    expect(cancelled.status).toBe(200);

    const res = await agent
      .post(`/api/damage/${assessment.assessment_id}/void`)
      .send({ void_reason: 'wrong call, log cancelled first' });
    expect(res.status).toBe(200);
  });
});
