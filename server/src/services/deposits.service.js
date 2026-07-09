import pool from '../db/pool.js';
import * as depositsDb from '../db/deposits.js';
import * as rentalsDb from '../db/rentals.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { enumOf, money } from '../shared/validate.js';
import { parsePagination } from '../shared/pagination.js';

// Deposits `status` ENUM minus 'Held' — 'Held' is the queue's *starting*
// state, not a resolve target. Derived from
// shared/enums.js rather than hard-coded, per ADR-0004.
const RESOLVE_TARGETS = ENUMS.depositStatus.filter((value) => value !== 'Held');

// A deposit can only be resolved once its rental is no longer "still out on
// time" — Returned, Overdue (forfeiture for non-return), or Cancelled.
const RESOLVABLE_RENTAL_STATUSES = ['Returned', 'Overdue', 'Cancelled'];

const MAX_NOTES_LENGTH = 255;

function optionalNotes(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    throw new AppError(400, 'notes must be a string');
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_NOTES_LENGTH) {
    throw new AppError(400, `notes must be at most ${MAX_NOTES_LENGTH} characters`);
  }
  return trimmed || null;
}

/**
 * `status` arrives from the controller as a raw (possibly undefined)
 * query-string value: omitted -> 'Held' (default queue view), 'all' -> null
 * (every status), an enum member -> itself, anything else -> 400.
 */
export async function list({ status, page, pageSize } = {}) {
  let validatedStatus;
  if (status === undefined) {
    validatedStatus = 'Held';
  } else if (status === 'all') {
    validatedStatus = null;
  } else {
    validatedStatus = enumOf(status, ENUMS.depositStatus, 'status');
  }

  const pagination = parsePagination({ page, pageSize });
  const filters = { status: validatedStatus };
  const rows = await depositsDb.list(pool, filters, { limit: pagination.limit, offset: pagination.offset });
  const total = await depositsDb.count(pool, filters);
  return { rows, total, page: pagination.page, pageSize: pagination.pageSize };
}

export async function getById(id) {
  const row = await depositsDb.getById(pool, id);
  if (!row) {
    throw new AppError(404, 'Deposit not found');
  }
  return row;
}

/** A7 refund suggestion — readable for any deposit regardless of status. */
export async function suggestion(id) {
  const existing = await depositsDb.getById(pool, id);
  if (!existing) {
    throw new AppError(404, 'Deposit not found');
  }
  return depositsDb.getSuggestion(pool, id);
}

/**
 * Resolve a Held deposit (PRD §5.6, D7/A7). Order: 404 (existence) ->
 * validate the body (400/422) -> markOverdue + rental-state guard (409) ->
 * guarded UPDATE -> 0 affected rows means a double-resolution race (409) ->
 * respond with the re-read resolved row.
 */
export async function resolve(id, body = {}) {
  const existing = await depositsDb.getById(pool, id);
  if (!existing) {
    throw new AppError(404, 'Deposit not found');
  }

  const status = enumOf(body.status, RESOLVE_TARGETS, 'status');
  const depositAmount = Number(existing.amount);

  let refundAmount;
  if (status === 'Full Refund') {
    if (body.refund_amount !== undefined && body.refund_amount !== null) {
      const supplied = money(body.refund_amount, 'refund_amount');
      if (supplied !== depositAmount) {
        throw new AppError(422, 'refund_amount must equal the deposit amount for a Full Refund (or be omitted)');
      }
    }
    refundAmount = depositAmount;
  } else if (status === 'Forfeited') {
    if (body.refund_amount !== undefined && body.refund_amount !== null) {
      const supplied = money(body.refund_amount, 'refund_amount');
      if (supplied !== 0) {
        throw new AppError(422, 'refund_amount must be 0.00 for a Forfeited deposit (or be omitted)');
      }
    }
    refundAmount = 0;
  } else {
    // Partial Refund — staff-entered, strictly between 0 and the deposit
    // amount. Presence is checked here (422, not validate.js's 400) because
    // a missing refund_amount on a Partial resolve is a business-rule
    // violation, not a malformed request.
    if (body.refund_amount === undefined || body.refund_amount === null || body.refund_amount === '') {
      throw new AppError(422, 'refund_amount is required for a Partial Refund');
    }
    const supplied = money(body.refund_amount, 'refund_amount');
    if (!(supplied > 0 && supplied < depositAmount)) {
      throw new AppError(
        422,
        `refund_amount must be strictly between 0 and ${existing.amount} for a Partial Refund — use Full Refund or Forfeited at the boundaries`
      );
    }
    refundAmount = supplied;
  }

  let method = null;
  if (body.method !== undefined && body.method !== null && body.method !== '') {
    method = enumOf(body.method, ENUMS.depositMethod, 'method');
  } else if (status !== 'Forfeited') {
    throw new AppError(422, 'method is required to resolve a deposit as Full Refund or Partial Refund');
  }

  const notes = optionalNotes(body.notes);

  await rentalsDb.markOverdue(pool);
  const fresh = await depositsDb.getById(pool, id);
  if (!fresh || !RESOLVABLE_RENTAL_STATUSES.includes(fresh.rental_status)) {
    throw new AppError(409, 'Deposit cannot be resolved while its rental is still out (Reserved/Active)');
  }

  const affectedRows = await depositsDb.resolve(pool, id, { status, refundAmount, method, notes });
  if (affectedRows === 0) {
    throw new AppError(409, 'Deposit was already resolved');
  }

  return depositsDb.getById(pool, id);
}

export default { list, getById, suggestion, resolve };
