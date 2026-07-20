import pool from '../db/pool.js';
import * as maintenanceDb from '../db/maintenance.js';
import * as maintenanceEventsDb from '../db/maintenanceEvents.js';
import * as inventoryDb from '../db/inventory.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { enumOf, positiveInt, money } from '../shared/validate.js';
import { canTransition, isOpen, CANCELLED } from '../shared/maintenanceStages.js';
import { parsePagination } from '../shared/pagination.js';

// POST's optional initial stage — a log is opened either booked-for-later or
// already-underway; every later stage implies progress that has to be
// recorded as a transition, and the terminal ones would close a log in the
// same breath as opening it. Derived subset, shared with the client's create
// form via /api/enums (ADR-0004) so both reject the same values.
const CREATE_STATUSES = ENUMS.maintenanceCreateStatuses;

// There is no PATCH-target whitelist any more: legality is a question about
// the log's CURRENT stage, not about the target alone, so it is answered by
// canTransition() against the locked row. This endpoint's status semantics
// are unchanged — 404 for a missing log, 409 for an illegal move, 422 for
// every other validation failure.

const MAX_DESCRIPTION_LENGTH = 500;
const MAX_PERFORMED_BY_LENGTH = 150;
const MAX_NOTE_LENGTH = 500;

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

/**
 * A log plus its full stage history. The events ride a second query rather
 * than a join onto getLogById: a one-to-many join would fan the log's own
 * columns out across a row per event, and every other caller of getLogById
 * wants exactly one row.
 */
export async function getById(id) {
  const row = await maintenanceDb.getLogById(pool, id);
  if (!row) {
    throw new AppError(404, 'Maintenance log not found');
  }
  const events = await maintenanceEventsDb.listEvents(pool, id);
  return { ...row, events };
}

/**
 * Create a log + flip the unit — one transaction. Body is validated before
 * the transaction opens; unit eligibility is checked against the
 * FOR-UPDATE-locked row inside it.
 */
export async function create(sessionUser, payload = {}) {
  const inventoryId = positiveInt(payload.inventory_id, 'inventory_id');
  const maintenanceType = enumOf(payload.maintenance_type, ENUMS.maintenanceType, 'maintenance_type');

  let status = 'Scheduled';
  if (payload.status !== undefined && payload.status !== null && payload.status !== '') {
    // Both terminal stages get their own 422 rather than falling through to
    // enumOf's generic 400: they are real stages being refused for a business
    // reason (a log has to exist before it can be closed), not malformed
    // input, and the message has to say which.
    if (!isOpen(payload.status) && ENUMS.maintenanceStatus.includes(payload.status)) {
      throw new AppError(
        422,
        `Cannot create a log directly as ${payload.status} — create it, then move it there`
      );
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

    // Opening a log is itself an event (from_stage NULL) — without it the
    // history would start at the first move and the tracker could not say
    // when the job was booked in, or by whom.
    await maintenanceEventsDb.insertEvent(conn, {
      maintenanceId,
      fromStage: null,
      toStage: status,
      note: description,
      recordedBy: sessionUser.staff_id,
    });

    await inventoryDb.markUnderMaintenance(conn, inventoryId);

    const row = await maintenanceDb.getLogById(conn, maintenanceId);
    const events = await maintenanceEventsDb.listEvents(conn, maintenanceId);
    await conn.commit();
    return { ...row, events };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * PATCH /:id/status — every stage change, by one path.
 *
 * One transaction throughout: lock the log, judge the move against the LOCKED
 * row, update, and (on a terminal stage) run the guarded availability revert
 * in that order, so the log that just finished no longer counts as open
 * against itself. Locking first is what lets a missing log be told apart from
 * an illegal move by the read itself — the previous shape inferred it from a
 * guarded UPDATE reporting 0 rows and then re-reading, two statements a
 * concurrent request could slip between.
 *
 * Lock order is unchanged from the old Completed path (Maintenance_Logs, then
 * Inventory); the explicit FOR UPDATE only lengthens the window in which the
 * log row was already exclusively locked by its own UPDATE.
 */
export async function advanceStage(sessionUser, id, body = {}) {
  const toStage = enumOf(body.status, ENUMS.maintenanceStatus, 'status');

  // Required on completion, and only then: finishing a job is the moment its
  // bill is known, and a Completed log with no cost would be a repair that
  // silently never reached the maintenance-cost report. Validated here so the
  // caller gets a 422 explaining what to send, ahead of the DB's
  // chk_maint_actual_on_complete backstop.
  const actualCost = optionalMoney(body.actual_cost, 'actual_cost');
  if (toStage === 'Completed' && actualCost === null) {
    throw new AppError(422, 'actual_cost is required to complete a log — record what the work cost');
  }

  // Cancelling is the one move that destroys information — it closes a job
  // that was genuinely opened, and the maintenance-cost report will never
  // account for it. Requiring a reason is what keeps a cancelled log
  // distinguishable from an abandoned one after the fact.
  const note = optionalText(body.note, 'note', MAX_NOTE_LENGTH);
  if (toStage === CANCELLED && note === null) {
    throw new AppError(422, 'note is required to cancel a log — record why the work was called off');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await maintenanceDb.lockLogById(conn, id);
    if (!existing) {
      throw new AppError(404, 'Maintenance log not found');
    }
    if (!canTransition(existing.status, toStage)) {
      throw new AppError(409, `Cannot move a log from ${existing.status} to ${toStage}`);
    }

    await maintenanceDb.updateStage(conn, id, toStage, actualCost);

    // Inside the same transaction as the move it describes, so the history
    // can never disagree with the log's own stage.
    await maintenanceEventsDb.insertEvent(conn, {
      maintenanceId: id,
      fromStage: existing.status,
      toStage,
      note,
      recordedBy: sessionUser.staff_id,
    });

    // Both terminal stages release the unit. Cancelling has to free it too —
    // the work is over either way, and a cancelled log that held its unit
    // would strand it 'Under Maintenance' with no exit, since the only manual
    // availability target is 'Retired'.
    if (!isOpen(toStage)) {
      await inventoryDb.revertFromMaintenance(conn, existing.inventory_id);
    }

    const row = await maintenanceDb.getLogById(conn, id);
    const events = await maintenanceEventsDb.listEvents(conn, id);
    await conn.commit();
    return { ...row, events };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * PATCH /:id — revise the estimate on an open log. This is a plain overwrite,
 * not a stage move: no event is recorded (Maintenance_Events models pipeline
 * transitions per ADR-0025, not field edits), and no timestamp changes. Only
 * open (non-terminal) logs may be revised — once a log is Completed or
 * Cancelled, `actual_cost` is the operative figure and the estimate is
 * history, not a forecast still in motion.
 */
export async function reviseEstimate(id, body = {}) {
  const estimatedCost = optionalMoney(body.estimated_cost, 'estimated_cost');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await maintenanceDb.lockLogById(conn, id);
    if (!existing) {
      throw new AppError(404, 'Maintenance log not found');
    }
    if (!isOpen(existing.status)) {
      throw new AppError(409, `Cannot revise the estimate on a ${existing.status} log — it is closed`);
    }

    await maintenanceDb.updateEstimatedCost(conn, id, estimatedCost);

    const row = await maintenanceDb.getLogById(conn, id);
    const events = await maintenanceEventsDb.listEvents(conn, id);
    await conn.commit();
    return { ...row, events };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export default { list, summary, getById, create, advanceStage, reviseEstimate };
