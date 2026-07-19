import pool from '../db/pool.js';
import * as penaltiesDb from '../db/penalties.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { enumOf, referenceNo, requiredString } from '../shared/validate.js';
import { parsePagination } from '../shared/pagination.js';

// Late_Penalties `status` ENUM minus 'Pending' — 'Pending' is the queue's
// starting state, not a resolve target. Derived from shared/enums.js rather
// than hard-coded (ADR-0004).
const RESOLVE_TARGETS = ENUMS.penaltyStatus.filter((value) => value !== 'Pending');

/**
 * `status` arrives from the controller as a raw (possibly undefined)
 * query-string value: omitted -> 'Pending' (default queue view), 'all' ->
 * null (every status), an enum member -> itself, anything else -> 400.
 */
export async function list({ status, page, pageSize } = {}) {
  let validatedStatus;
  if (status === undefined) {
    validatedStatus = 'Pending';
  } else if (status === 'all') {
    validatedStatus = null;
  } else {
    validatedStatus = enumOf(status, ENUMS.penaltyStatus, 'status');
  }

  const pagination = parsePagination({ page, pageSize });
  const filters = { status: validatedStatus };
  const rows = await penaltiesDb.list(pool, filters, { limit: pagination.limit, offset: pagination.offset });
  const total = await penaltiesDb.count(pool, filters);
  return { rows, total, page: pagination.page, pageSize: pagination.pageSize };
}

/**
 * Card data for the summary/overview view: one entry per penalty status,
 * zero-filled from ENUMS.penaltyStatus in enum order (ADR-0004) so a status
 * with no rows still ships a card (count 0, amount '0.00'). Money stays the
 * DECIMAL string SQL produced — never coerced in JS.
 */
export async function summary() {
  const rows = await penaltiesDb.summaryByStatus(pool);
  const byStatus = new Map(rows.map((row) => [row.status, row]));
  return {
    by_status: ENUMS.penaltyStatus.map((status) => {
      const row = byStatus.get(status);
      return { status, count: row?.count ?? 0, amount_total: row?.amount_total ?? '0.00' };
    }),
  };
}

export async function getById(id) {
  const row = await penaltiesDb.getById(pool, id);
  if (!row) {
    throw new AppError(404, 'Penalty not found');
  }
  return row;
}

/**
 * Resolve a Pending penalty (D2, PRD §5.9). No rental-state guard
 * needed — a penalty row only ever exists on a Returned rental (F9 creates
 * it inside the return transaction). Order: 404 -> validate target status
 * -> authorize (403, waivers only) -> validate the rest of the body (400/422)
 * -> guarded UPDATE -> 0 affected rows means a double-resolution race (409)
 * -> respond with the re-read resolved row.
 *
 * `sessionUser` is the acting staff record, passed in by the controller from
 * the session — never trusted from the request body.
 */
export async function resolve(sessionUser, id, body = {}) {
  const existing = await penaltiesDb.getById(pool, id);
  if (!existing) {
    throw new AppError(404, 'Penalty not found');
  }

  const status = enumOf(body.status, RESOLVE_TARGETS, 'status');

  // Waiving is the one outcome that collects nothing: the charge stops
  // counting against the deposit, it cannot be re-assessed (there is no path
  // back to Pending), and the money is simply gone. Collecting stays
  // Staff-level — an admin gate on the whole endpoint would over-gate the
  // routine half of the job (see routes/penalties.js). Checked here rather
  // than as route middleware for exactly that reason, mirroring the
  // charge_override check in damage.service.js.
  let waiveReason = null;
  if (status === 'Waived') {
    if (sessionUser.role !== 'Administrator') {
      throw new AppError(403, 'Only an administrator may waive a late penalty');
    }
    // Trimmed before the emptiness test: a whitespace-only reason is a missing
    // reason, and must land on the same 422 as an absent one rather than
    // slipping through to requiredString's 400.
    if (typeof body.waive_reason !== 'string' || body.waive_reason.trim() === '') {
      throw new AppError(422, 'waive_reason is required to waive a penalty — record why the charge was written off');
    }
    waiveReason = requiredString(body.waive_reason, 'waive_reason', 500);
  } else if (body.waive_reason !== undefined && body.waive_reason !== null && body.waive_reason !== '') {
    throw new AppError(422, 'waive_reason must not be supplied unless waiving a penalty');
  }

  let resolutionMethod = null;
  if (status === 'Resolved') {
    if (body.resolution_method === undefined || body.resolution_method === null || body.resolution_method === '') {
      throw new AppError(422, 'resolution_method is required to resolve a penalty as Resolved');
    }
    resolutionMethod = enumOf(body.resolution_method, ENUMS.penaltyResolutionMethod, 'resolution_method');
  } else if (body.resolution_method !== undefined && body.resolution_method !== null && body.resolution_method !== '') {
    throw new AppError(422, 'resolution_method must not be supplied when waiving a penalty');
  }

  let paymentMethod = null;
  let referenceNoValue = null;
  if (resolutionMethod === 'Separate Payment') {
    if (body.payment_method === undefined || body.payment_method === null || body.payment_method === '') {
      throw new AppError(422, 'payment_method is required to resolve a penalty via Separate Payment');
    }
    paymentMethod = enumOf(body.payment_method, ENUMS.depositMethod, 'payment_method');
    referenceNoValue = referenceNo(body.reference_no, paymentMethod, 'reference_no');
  } else if (
    (body.payment_method !== undefined && body.payment_method !== null && body.payment_method !== '') ||
    (body.reference_no !== undefined && body.reference_no !== null && body.reference_no !== '')
  ) {
    throw new AppError(422, 'payment_method/reference_no must not be supplied unless resolving via Separate Payment');
  }

  const affectedRows = await penaltiesDb.resolve(pool, id, {
    status,
    resolutionMethod,
    paymentMethod,
    referenceNo: referenceNoValue,
    resolvedBy: sessionUser.staff_id,
    waiveReason,
  });
  if (affectedRows === 0) {
    throw new AppError(409, 'Penalty was already resolved');
  }

  return penaltiesDb.getById(pool, id);
}

export default { list, getById, resolve };
