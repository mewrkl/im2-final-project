import pool from '../db/pool.js';
import * as maintenanceDb from '../db/maintenance.js';
import * as inventoryDb from '../db/inventory.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { enumOf, positiveInt, money } from '../shared/validate.js';
import { parsePagination } from '../shared/pagination.js';

// POST's optional initial status — only 'Scheduled' or 'In Progress' may be
// chosen at creation; 'Completed' is rejected 422 (historical work is
// entered as create-then-complete, mirroring the deposit/penalty
// single-resolution philosophy).
const CREATE_STATUSES = ['Scheduled', 'In Progress'];

// PATCH's legal targets. Anything else (including 'Scheduled' — a real enum
// value but never a legal PATCH target) is a 422: this endpoint's status
// semantics are 404 for a missing log, 409 for a state conflict on an
// otherwise-valid target, and 422 for every other validation failure.
const PATCH_STATUSES = ['In Progress', 'Completed'];

const MAX_DESCRIPTION_LENGTH = 500;
const MAX_PERFORMED_BY_LENGTH = 150;

function optionalText(value, field, maxLength) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    throw new AppError(400, `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new AppError(400, `${field} must be at most ${maxLength} characters`);
  }
  return trimmed || null;
}

function optionalMoney(value, field) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  return money(value, field);
}

/**
 * `status`/`inventory` arrive from the controller as raw (possibly
 * undefined) query-string values. `status` junk is 422 (this module's
 * validation-failure status, per the endpoint table); `inventory` is a plain
 * positive-int shape check (400), consistent with every other list filter
 * in the app.
 */
export async function list({ status, inventoryId, page, pageSize } = {}) {
  let validatedStatus;
  if (status !== undefined) {
    if (!ENUMS.maintenanceStatus.includes(status)) {
      throw new AppError(422, `status must be one of: ${ENUMS.maintenanceStatus.join(', ')}`);
    }
    validatedStatus = status;
  }
  const validatedInventoryId = inventoryId !== undefined ? positiveInt(inventoryId, 'inventory') : undefined;
  const pagination = parsePagination({ page, pageSize });

  const filters = { status: validatedStatus, inventoryId: validatedInventoryId };
  const rows = await maintenanceDb.listLogs(pool, filters, { limit: pagination.limit, offset: pagination.offset });
  const total = await maintenanceDb.count(pool, filters);
  return { rows, total, page: pagination.page, pageSize: pagination.pageSize };
}

/**
 * Card data for the summary/overview view: one entry per maintenance
 * status, zero-filled from ENUMS.maintenanceStatus in enum order (ADR-0004)
 * so a status with no rows still ships a card (count 0, both totals '0.00').
 * Money stays the DECIMAL string SQL produced — never coerced in JS.
 *
 * Both totals ship for every status even though only one is meaningful per
 * card (open work has estimates, finished work has bills) — which of the two
 * a card shows is a presentation choice, and keeping the payload uniform
 * means the client picks rather than the server guessing.
 */
export async function summary() {
  const rows = await maintenanceDb.summaryByStatus(pool);
  const byStatus = new Map(rows.map((row) => [row.status, row]));
  return {
    by_status: ENUMS.maintenanceStatus.map((status) => {
      const row = byStatus.get(status);
      return {
        status,
        count: row?.count ?? 0,
        estimated_total: row?.estimated_total ?? '0.00',
        actual_total: row?.actual_total ?? '0.00',
      };
    }),
  };
}

export async function getById(id) {
  const row = await maintenanceDb.getLogById(pool, id);
  if (!row) {
    throw new AppError(404, 'Maintenance log not found');
  }
  return row;
}

/**
 * Create a log + flip the unit — one transaction. Body is validated before
 * the transaction opens; unit eligibility is checked against the
 * FOR-UPDATE-locked row inside it.
 */
export async function create(payload = {}) {
  const inventoryId = positiveInt(payload.inventory_id, 'inventory_id');
  const maintenanceType = enumOf(payload.maintenance_type, ENUMS.maintenanceType, 'maintenance_type');

  let status = 'Scheduled';
  if (payload.status !== undefined && payload.status !== null && payload.status !== '') {
    if (payload.status === 'Completed') {
      throw new AppError(422, 'Cannot create a log directly as Completed — create it, then complete it');
    }
    status = enumOf(payload.status, CREATE_STATUSES, 'status');
  }

  const description = optionalText(payload.description, 'description', MAX_DESCRIPTION_LENGTH);
  // Stays NULL when omitted rather than defaulting to 0 — an unquoted job and
  // a genuinely free one are different claims, and only the log's own history
  // can tell them apart once the number is stored.
  const estimatedCost = optionalMoney(payload.estimated_cost, 'estimated_cost');
  const performedBy = optionalText(payload.performed_by, 'performed_by', MAX_PERFORMED_BY_LENGTH);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [unit] = await inventoryDb.lockByIds(conn, [inventoryId]);
    if (!unit) {
      throw new AppError(404, 'Unit not found');
    }
    if (unit.availability === 'Rented Out') {
      throw new AppError(409, 'Unit is Rented Out — return it before logging maintenance');
    }
    if (unit.availability === 'Retired') {
      throw new AppError(409, 'Unit is Retired — it cannot re-enter service via maintenance');
    }

    const maintenanceId = await maintenanceDb.insertLog(conn, {
      inventoryId,
      maintenanceType,
      status,
      description,
      estimatedCost,
      performedBy,
    });

    await inventoryDb.markUnderMaintenance(conn, inventoryId);

    const row = await maintenanceDb.getLogById(conn, maintenanceId);
    await conn.commit();
    return row;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * PATCH /:id/status. `-> In Progress` is a single guarded statement on the
 * pool (no transaction needed for one statement). `-> Completed` is a
 * transaction: the guarded log UPDATE, then the guarded availability revert
 * (see inventory.js's revertFromMaintenance), run in that order so the
 * just-completed log no longer counts as open against itself.
 */
export async function updateStatus(id, body = {}) {
  if (!PATCH_STATUSES.includes(body.status)) {
    throw new AppError(422, `status must be one of: ${PATCH_STATUSES.join(', ')}`);
  }
  const status = body.status;

  // Required on completion, and only then: finishing a job is the moment its
  // bill is known, and a Completed log with no cost would be a repair that
  // silently never reached the maintenance-cost report. Validated here so the
  // caller gets a 422 explaining what to send, ahead of the DB's
  // chk_maint_actual_on_complete backstop.
  const actualCost = optionalMoney(body.actual_cost, 'actual_cost');
  if (status === 'Completed' && actualCost === null) {
    throw new AppError(422, 'actual_cost is required to complete a log — record what the work cost');
  }

  if (status === 'In Progress') {
    const affectedRows = await maintenanceDb.markInProgress(pool, id);
    if (affectedRows === 0) {
      const existing = await maintenanceDb.getLogById(pool, id);
      if (!existing) {
        throw new AppError(404, 'Maintenance log not found');
      }
      throw new AppError(409, `Cannot move a log from ${existing.status} to In Progress`);
    }
    return maintenanceDb.getLogById(pool, id);
  }

  // status === 'Completed'
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const beforeUpdate = await maintenanceDb.getLogById(conn, id);
    const affectedRows = await maintenanceDb.markCompleted(conn, id, actualCost);
    if (affectedRows === 0) {
      if (!beforeUpdate) {
        throw new AppError(404, 'Maintenance log not found');
      }
      throw new AppError(409, `Cannot move a log from ${beforeUpdate.status} to Completed`);
    }

    await inventoryDb.revertFromMaintenance(conn, beforeUpdate.inventory_id);

    const row = await maintenanceDb.getLogById(conn, id);
    await conn.commit();
    return row;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export default { list, summary, getById, create, updateStatus };
