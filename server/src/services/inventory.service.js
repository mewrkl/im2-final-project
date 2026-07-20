import pool from '../db/pool.js';
import * as inventoryDb from '../db/inventory.js';
import * as categoriesDb from '../db/categories.js';
import * as rentalsDb from '../db/rentals.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { parsePagination } from '../shared/pagination.js';

// Single-statement writes only — no transactions needed here (ADR-0005).

/** Returns the paginated `{ rows, total, page, pageSize }` shape (Workstream C). */
export async function list({ availability, categoryId, search, page, pageSize } = {}) {
  const pagination = parsePagination({ page, pageSize });
  const filters = { availability, categoryId, search };
  const rows = await inventoryDb.list(pool, filters, { limit: pagination.limit, offset: pagination.offset });
  const total = await inventoryDb.count(pool, filters);
  return { rows, total, page: pagination.page, pageSize: pagination.pageSize };
}

/**
 * Card data for the summary/overview view: one entry per availability
 * value, zero-filled from ENUMS.availability in enum order (ADR-0004) so a
 * status with no units still ships a card (count 0).
 */
export async function summary() {
  const rows = await inventoryDb.summaryByAvailability(pool);
  const byAvailability = new Map(rows.map((row) => [row.availability, row]));
  return {
    by_availability: ENUMS.availability.map((availability) => {
      const row = byAvailability.get(availability);
      return { availability, count: row?.count ?? 0 };
    }),
  };
}

export async function getById(id) {
  const row = await inventoryDb.getById(pool, id);
  if (!row) {
    throw new AppError(404, 'Unit not found');
  }
  return row;
}

/** Exact-match serial lookup for the QR/USB-scanner workflow — same joined row shape as getById. */
export async function getBySerial(serial) {
  const row = await inventoryDb.findBySerial(pool, serial);
  if (!row) {
    throw new AppError(404, 'No unit with this serial number');
  }
  return row;
}

/**
 * Rejects a future `acquired_date` (ADR-0006 — no JS date math: the
 * comparison runs in SQL against the DB server's own clock). This is
 * deliberately NOT a CHECK constraint: MySQL 8 forbids non-deterministic
 * functions (CURDATE(), NOW(), ...) in a CHECK expression (errno 3814),
 * so a "not in the future" rule can only live here, in the service layer,
 * where "today" can be evaluated at write time. See db/data-dictionary.md
 * for the full write-up.
 */
async function rejectFutureAcquiredDate(acquiredDate) {
  if (!acquiredDate) return;
  const [[dateCheck]] = await pool.query('SELECT (? <= CURDATE()) AS ok', [acquiredDate]);
  if (!dateCheck.ok) {
    throw new AppError(400, 'acquired_date cannot be in the future');
  }
}

/**
 * data: { category_id, serial_number, model, brand, daily_rate,
 *         replacement_cost, condition_notes, acquired_date }
 *         (no deposit_amount — the deposit is derived, ADR-0013)
 * Duplicate-serial pre-check (`ER_DUP_ENTRY` is the race-safe backstop) and
 * category-existence pre-check (`ER_NO_REFERENCED_ROW_2` is the backstop).
 */
export async function create(data) {
  await rejectFutureAcquiredDate(data.acquired_date);

  const category = await categoriesDb.getById(pool, data.category_id);
  if (!category) {
    throw new AppError(422, 'Unknown category');
  }

  const existing = await inventoryDb.findBySerial(pool, data.serial_number);
  if (existing) {
    throw new AppError(409, 'A unit with this serial number already exists');
  }

  try {
    const insertId = await inventoryDb.create(pool, data);
    return inventoryDb.getById(pool, insertId);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'A unit with this serial number already exists');
    }
    if (err && err.code === 'ER_NO_REFERENCED_ROW_2') {
      throw new AppError(422, 'Unknown category');
    }
    throw err;
  }
}

/** data mirrors `create` — never includes `availability` (structurally excluded at the db layer). */
export async function update(id, data) {
  await getById(id); // 404s if missing
  await rejectFutureAcquiredDate(data.acquired_date);

  const category = await categoriesDb.getById(pool, data.category_id);
  if (!category) {
    throw new AppError(422, 'Unknown category');
  }

  const existing = await inventoryDb.findBySerial(pool, data.serial_number);
  if (existing && existing.inventory_id !== id) {
    throw new AppError(409, 'A unit with this serial number already exists');
  }

  try {
    await inventoryDb.update(pool, id, data);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'A unit with this serial number already exists');
    }
    if (err && err.code === 'ER_NO_REFERENCED_ROW_2') {
      throw new AppError(422, 'Unknown category');
    }
    throw err;
  }

  return inventoryDb.getById(pool, id);
}

/**
 * Enforces the manual availability-flip rules:
 *  - target not in manualAvailabilityTargets -> 422 (well-formed enum value,
 *    forbidden by business rule — the controller already rejected an
 *    unknown string with a 400 via enumOf).
 *  - current state Rented Out or Retired -> 409 (protected/terminal source
 *    states); read current row first via a plain pool read, no lock needed.
 *  - same-state PATCH -> idempotent 200 no-op.
 */
export async function setAvailability(id, availability) {
  const current = await getById(id); // 404s if missing

  if (!ENUMS.manualAvailabilityTargets.includes(availability)) {
    throw new AppError(422, `availability must be one of: ${ENUMS.manualAvailabilityTargets.join(', ')}`);
  }

  if (current.availability === availability) {
    return current; // idempotent no-op
  }

  if (current.availability === 'Rented Out') {
    throw new AppError(409, 'Unit is currently rented out');
  }
  if (current.availability === 'Retired') {
    throw new AppError(409, 'Unit is retired');
  }

  await inventoryDb.setAvailability(pool, id, availability);
  return inventoryDb.getById(pool, id);
}

/** Unit rental history: verifies the unit exists, flips overdue rentals, then reads the line history. */
export async function history(id) {
  await getById(id); // 404s if missing
  await rentalsDb.markOverdue(pool); // ADR-0009: flip before every consumer that displays rental status
  return rentalsDb.listForInventory(pool, id);
}

export default { list, summary, getById, getBySerial, create, update, setAvailability, history };
