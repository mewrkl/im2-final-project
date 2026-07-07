import pool from '../db/pool.js';
import * as damageDb from '../db/damage.js';
import * as maintenanceDb from '../db/maintenance.js';
import * as inventoryDb from '../db/inventory.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { positiveInt, boolean, MONEY_MAX } from '../shared/validate.js';

const MAX_DESCRIPTION_LENGTH = 500;

// Same eligibility table as F11's POST (maintenance.service.create) — a
// spawned log reuses that transaction's rules verbatim, so the two 409s
// read identically to staff regardless of which endpoint they came from.

function severityEnum(value) {
  if (!ENUMS.damageSeverity.includes(value)) {
    throw new AppError(422, `severity must be one of: ${ENUMS.damageSeverity.join(', ')}`);
  }
  return value;
}

function requiredDescription(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AppError(422, 'description is required');
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_DESCRIPTION_LENGTH) {
    throw new AppError(422, `description must be at most ${MAX_DESCRIPTION_LENGTH} characters`);
  }
  return trimmed;
}

/**
 * Optional, defaults to 0.00; a present-but-invalid, negative, or
 * over-MONEY_MAX value is a business-rule 422, not the shape-check 400
 * shared/validate.js's money() throws — MONEY_MAX itself is still the one
 * shared boundary (the largest value a DECIMAL(10,2) column can hold).
 */
function nonNegativeMoney(value, field) {
  if (value === undefined || value === null || value === '') {
    return 0;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new AppError(422, `${field} must be a non-negative decimal number`);
  }
  if (n > MONEY_MAX) {
    throw new AppError(422, `${field} must be at most ${MONEY_MAX}`);
  }
  return n;
}

/**
 * GET's `?rental_item=` filter — junk is a 422 (a query-filter validation
 * failure), not the 400 shape check used for path/body ids. A repeated
 * query param (`?rental_item=a&rental_item=b`) arrives as an array, not a
 * string — rejected here rather than silently falling through to "list
 * all" (Number(['6']) would otherwise coerce a single-element array).
 */
function optionalRentalItemFilter(value) {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new AppError(422, 'rental_item must be a single positive integer');
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new AppError(422, 'rental_item must be a positive integer');
  }
  return n;
}

export async function list({ rentalItem } = {}) {
  const id = optionalRentalItemFilter(rentalItem);
  return damageDb.listByRentalItem(pool, id);
}

export async function getById(id) {
  const row = await damageDb.getById(pool, id);
  if (!row) {
    throw new AppError(404, 'Damage assessment not found');
  }
  return row;
}

/**
 * Create an assessment, optionally spawning a linked Corrective maintenance
 * log — one transaction (structure.md §3.1). `sessionUser` is the trusted
 * req.session.user payload (never the request body) so assessed_by can't be
 * spoofed. Body validated before the transaction opens (mirrors
 * rentals.service.checkout / maintenance.service.create).
 */
export async function create(sessionUser, payload = {}) {
  const rentalItemId = positiveInt(payload.rental_item_id, 'rental_item_id');
  const severity = severityEnum(payload.severity);
  const description = requiredDescription(payload.description);
  const repairCost = nonNegativeMoney(payload.repair_cost, 'repair_cost');
  const chargeToCustomer = nonNegativeMoney(payload.charge_to_customer, 'charge_to_customer');

  let spawnMaintenance = false;
  if (payload.spawnMaintenance !== undefined && payload.spawnMaintenance !== null && payload.spawnMaintenance !== '') {
    spawnMaintenance = boolean(payload.spawnMaintenance, 'spawnMaintenance');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Lock order: Rental_Items -> Inventory (same relative order as the
    // return flow's writes — no lock cycle with a concurrent return).
    const line = await damageDb.lockRentalItem(conn, rentalItemId);
    if (!line) {
      throw new AppError(404, 'Rental line not found');
    }
    if (line.returned_at === null) {
      throw new AppError(409, 'Line has not been returned yet — damage is documented at or after return');
    }
    if (line.return_condition === 'Good') {
      throw new AppError(409, 'Line was returned Good — an assessment on it would contradict the recorded condition');
    }

    const duplicate = await damageDb.findByRentalItem(conn, rentalItemId);
    if (duplicate) {
      throw new AppError(409, 'This line already has a damage assessment');
    }

    if (spawnMaintenance) {
      const [unit] = await inventoryDb.lockByIds(conn, [line.inventory_id]);
      if (!unit) {
        throw new AppError(404, 'Unit not found');
      }
      if (unit.availability === 'Rented Out') {
        throw new AppError(409, 'Unit is Rented Out — it was re-rented before this damage was recorded');
      }
      if (unit.availability === 'Retired') {
        throw new AppError(409, 'Unit is Retired — it cannot be sent to maintenance');
      }
    }

    const assessmentId = await damageDb.insertAssessment(conn, {
      rentalItemId,
      assessedBy: sessionUser.staff_id,
      severity,
      description,
      repairCost,
      chargeToCustomer,
    });

    if (spawnMaintenance) {
      // Spawned-log fields are derived, not client-supplied (decision 5):
      // Corrective / Scheduled / the assessment's own description / cost =
      // repair_cost. Reuses F11's insertLog + markUnderMaintenance so there
      // is one availability-flip implementation in the codebase.
      await maintenanceDb.insertLog(conn, {
        inventoryId: line.inventory_id,
        maintenanceType: 'Corrective',
        status: 'Scheduled',
        description,
        cost: repairCost,
        performedBy: null,
        assessmentId,
      });
      await inventoryDb.markUnderMaintenance(conn, line.inventory_id);
    }

    const row = await damageDb.getById(conn, assessmentId);
    await conn.commit();
    return row;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export default { list, getById, create };
