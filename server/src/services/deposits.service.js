import pool from '../db/pool.js';
import * as depositsDb from '../db/deposits.js';
import * as damageDb from '../db/damage.js';
import * as penaltiesDb from '../db/penalties.js';
import * as rentalsDb from '../db/rentals.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { enumOf, money, referenceNo } from '../shared/validate.js';
import { parsePagination } from '../shared/pagination.js';

// Deposits `status` ENUM minus 'Held' — 'Held' is the queue's *starting*
// state, not a resolve target. Derived from
// shared/enums.js rather than hard-coded, per ADR-0004.
const RESOLVE_TARGETS = ENUMS.depositStatus.filter((value) => value !== 'Held');

// A deposit can only be resolved once its rental is closed out — Returned.
// (Cancelled used to sit alongside it until ADR-0023 removed the status: the
// app never had a cancellation workflow, so the branch was unreachable.)
//
// 'Overdue' was deliberately removed. It used to allow forfeiting against a
// customer who never came back, but that path was a dead end: the units stay
// 'Rented Out' forever and no assessment can be filed on an unreturned line, so
// the shop kept the money with no record of what it was for. Closing the rental
// out through the return flow — marking the missing units Lost — retires them,
// opens the assessment path, and arrives here with a settlement that can be
// justified.
const RESOLVABLE_RENTAL_STATUSES = ['Returned'];

// `uncoveredStatus` minus 'Outstanding' — the balance's *starting* state, not
// somewhere staff can move it back to. Derived from shared/enums.js (ADR-0004).
const SETTLE_TARGETS = ENUMS.uncoveredStatus.filter((value) => value !== 'Outstanding');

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
 *
 * `uncovered` is a separate, optional filter on Deposits.uncovered_status
 * (ADR-0004: validated against the shared ENUMS.uncoveredStatus, never
 * hard-coded). It composes with an EXPLICIT `status` — but it suppresses
 * status's 'Held' default, and that exception is load-bearing rather than
 * convenience. `uncovered_amount` is only ever written when a deposit is
 * resolved, so a Held deposit's balance is always NULL by construction:
 * inheriting the default would make `?uncovered=Outstanding` a structurally
 * empty page, every time, while the dashboard tile beside it counted rows.
 * These are two different queues — "deposits awaiting resolution" and "money
 * still owed after one" — and the second must not inherit the first's default.
 * An explicit `?status=Held&uncovered=Outstanding` is still honoured literally
 * and still returns nothing, because that is what it asks for.
 */
export async function list({ status, uncovered, page, pageSize } = {}) {
  const validatedUncovered =
    uncovered === undefined ? null : enumOf(uncovered, ENUMS.uncoveredStatus, 'uncovered');

  let validatedStatus;
  if (status === undefined) {
    validatedStatus = validatedUncovered === null ? 'Held' : null;
  } else if (status === 'all') {
    validatedStatus = null;
  } else {
    validatedStatus = enumOf(status, ENUMS.depositStatus, 'status');
  }

  const pagination = parsePagination({ page, pageSize });
  const filters = { status: validatedStatus, uncovered: validatedUncovered };
  const rows = await depositsDb.list(pool, filters, { limit: pagination.limit, offset: pagination.offset });
  const total = await depositsDb.count(pool, filters);
  return { rows, total, page: pagination.page, pageSize: pagination.pageSize };
}

/**
 * Card data for the summary/overview view: one entry per deposit status,
 * zero-filled from ENUMS.depositStatus (ADR-0004) so a status with no rows
 * still ships a card, plus a per-method breakdown for the collection-method
 * chart, zero-filled from ENUMS.depositMethod. Both in enum order. Money
 * stays the DECIMAL string SQL produced — never coerced in JS.
 *
 * Unlike list(), this does NOT default status to 'Held' — the summary
 * aggregates every status, since the whole point is one card per status.
 *
 * NO uncovered/balance-owed figures anywhere in this payload. That
 * presentation was deliberately relocated off the Deposits page onto the
 * dashboard (ADR-0013) — `?uncovered=` still works as a pure table filter
 * for the dashboard's "Outstanding balances" deep-link, but the summary/
 * overview state must never surface a balance-owed card, field, or figure.
 * Do not reintroduce one here.
 */
export async function summary() {
  const statusRows = await depositsDb.summaryByStatus(pool);
  const byStatus = new Map(statusRows.map((row) => [row.status, row]));

  const methodRows = await depositsDb.countByCollectionMethod(pool);
  const byMethod = new Map(methodRows.map((row) => [row.method, row]));

  return {
    by_status: ENUMS.depositStatus.map((status) => {
      const row = byStatus.get(status);
      return {
        status,
        count: row?.count ?? 0,
        amount_total: row?.amount_total ?? '0.00',
        refund_total: row?.refund_total ?? '0.00',
        retained_total: row?.retained_total ?? '0.00',
      };
    }),
    by_collection_method: ENUMS.depositMethod.map((method) => {
      const row = byMethod.get(method);
      return { method, count: row?.count ?? 0 };
    }),
  };
}

export async function getById(id) {
  const row = await depositsDb.getById(pool, id);
  if (!row) {
    throw new AppError(404, 'Deposit not found');
  }
  return row;
}

/**
 * A7 refund suggestion — readable for any deposit regardless of status.
 *
 * `unassessed_lines` rides along because the suggestion is what the resolve
 * screen is built from, and a Damaged or Lost line with no assessment blocks
 * every resolve target (see `resolve` below). Without it the screen reads
 * 0.00 in charges and offers a Full Refund that the server can only reject —
 * the number looks settled precisely because the cost has not been priced
 * yet.
 */
export async function suggestion(id) {
  const existing = await depositsDb.getById(pool, id);
  if (!existing) {
    throw new AppError(404, 'Deposit not found');
  }
  const row = await depositsDb.getSuggestion(pool, id);
  const unassessed = await damageDb.listUnassessedChargeableLines(pool, existing.rental_id);
  return {
    ...row,
    unassessed_lines: unassessed.map((line) => ({
      rental_item_id: line.rental_item_id,
      serial_number: line.serial_number,
      return_condition: line.return_condition,
    })),
  };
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

  // refund_method/refund_reference_no describe the OUT side of settlement —
  // ADR-0020 split these off from collection_method/reference_no (the IN
  // side, written once at checkout and never touched again by this
  // function). Forfeited pays nothing out, so both fields are stray there.
  let refundMethod = null;
  let refundReferenceNo = null;
  if (status === 'Forfeited') {
    if (
      (body.refund_method !== undefined && body.refund_method !== null && body.refund_method !== '') ||
      (body.refund_reference_no !== undefined && body.refund_reference_no !== null && body.refund_reference_no !== '')
    ) {
      throw new AppError(422, 'refund_method/refund_reference_no must not be supplied when forfeiting a deposit');
    }
  } else {
    if (body.refund_method === undefined || body.refund_method === null || body.refund_method === '') {
      throw new AppError(422, 'refund_method is required to resolve a deposit as Full Refund or Partial Refund');
    }
    refundMethod = enumOf(body.refund_method, ENUMS.depositMethod, 'refund_method');
    refundReferenceNo = referenceNo(body.refund_reference_no, refundMethod, 'refund_reference_no');
  }

  const notes = optionalNotes(body.notes);

  // Runs on the pool, before the transaction opens — markOverdue is an
  // idempotent correction of a time-derived fact and must never sit inside
  // another transaction (ADR-0009).
  await rentalsDb.markOverdue(pool);

  // Resolution is a transaction, not a lone guarded UPDATE. The shortfall
  // stored below is derived from the rental's charges, so reading those charges
  // and writing the snapshot has to be atomic against a concurrent
  // `POST /api/damage`. Without the lock both calls succeeded and the
  // assessment landed after the snapshot was computed — charges on record, no
  // balance owed, the money gone. damage.service.js locks this same row.
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const locked = await depositsDb.lockById(conn, id);
    if (!locked) {
      throw new AppError(404, 'Deposit not found');
    }
    // Re-checked under the lock, so it also covers the double-resolve race the
    // old `WHERE status = 'Held'` guard used to catch on its own.
    if (locked.status !== 'Held') {
      throw new AppError(409, 'Deposit was already resolved');
    }

    // Non-locking read: the rental's status must not be locked here, or this
    // would deadlock against the return flow (which locks Rentals first).
    const fresh = await depositsDb.getById(conn, id);
    if (!RESOLVABLE_RENTAL_STATUSES.includes(fresh.rental_status)) {
      throw new AppError(
        409,
        'Deposit cannot be resolved until its rental is closed out — process the return first, marking any unit that will not come back as Lost'
      );
    }

    // A Lost unit is gone for good, and a Damaged unit still needs its cost
    // priced — either way what it cost is not optional. Without this the
    // deposit could be resolved against a loss or a damage charge the records
    // never priced — exactly the deposit dispute this system exists to
    // prevent. It also closes the other half of the trap: once this deposit
    // leaves 'Held', damage.service.js refuses any further assessment on this
    // rental, so an unassessed Damaged line let through here could never be
    // priced again.
    const unassessed = await damageDb.listUnassessedChargeableLines(conn, fresh.rental_id);
    if (unassessed.length > 0) {
      const named = unassessed.map((line) => `${line.serial_number} (${line.return_condition})`).join(', ');
      throw new AppError(
        422,
        `Record a damage assessment for every Damaged or Lost unit before settling this deposit — still unassessed: ${named}`
      );
    }

    // The penalty must be decided before the refund is worked out against it
    // (ADR-0018). getSuggestion counts a Pending penalty exactly like a
    // Resolved/Deposit Deduction one, so resolving the deposit first and
    // waiving after under-refunds the customer against a penalty that no
    // longer exists — and there is no way back, because resolution is
    // terminal. Unlike the damage gate above, this asks staff for nothing they
    // do not already have: collect it or waive it, no external figure needed.
    const pendingPenalty = await penaltiesDb.findPendingByRental(conn, fresh.rental_id);
    if (pendingPenalty) {
      throw new AppError(
        422,
        `Resolve or waive this rental's ${pendingPenalty.penalty_amount} late penalty before settling the deposit — the suggested refund is worked out against it, and settling first would charge the customer for a penalty that may yet be waived`
      );
    }

    const suggestion = await depositsDb.getSuggestion(conn, id);
    const chargesTotal = Number(suggestion.penalty_due) + Number(suggestion.damage_charges);
    if (status === 'Full Refund' && chargesTotal > 0) {
      throw new AppError(
        422,
        `This rental carries ${suggestion.penalty_due} in penalty and ${suggestion.damage_charges} in damage charges — a Full Refund would contradict them. Use Partial Refund or Forfeited.`
      );
    }

    // The shortfall follows the refund staff actually chose, not the
    // suggestion, and is frozen here (ADR-0007): it is the record of what was
    // owed at settlement. computeUncovered returns null when nothing is owed —
    // the paired CHECK keeps amount and status NULL together.
    const uncoveredAmount = await depositsDb.computeUncovered(conn, id, refundAmount);

    await depositsDb.resolve(conn, id, { status, refundAmount, refundMethod, refundReferenceNo, notes, uncoveredAmount });
    const row = await depositsDb.getById(conn, id);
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
 * Close out a shortfall the customer owed: Outstanding -> Paid or Written Off.
 * Guarded UPDATE, no transaction — the WHERE clause is the concurrency control
 * (same shape as `resolve` and penalties' resolve). `uncovered_amount` is never
 * touched: what was owed at settlement is a financial record (ADR-0007), so
 * this only moves where it stands.
 */
export async function settleBalance(id, body = {}) {
  const existing = await depositsDb.getById(pool, id);
  if (!existing) {
    throw new AppError(404, 'Deposit not found');
  }

  const uncoveredStatus = enumOf(body.uncovered_status, SETTLE_TARGETS, 'uncovered_status');

  if (existing.uncovered_amount === null) {
    throw new AppError(422, 'This deposit has no uncovered balance to settle');
  }

  let balanceMethod = null;
  let balanceReferenceNo = null;
  if (uncoveredStatus === 'Paid') {
    if (body.balance_method === undefined || body.balance_method === null || body.balance_method === '') {
      throw new AppError(422, 'balance_method is required to settle a balance as Paid');
    }
    balanceMethod = enumOf(body.balance_method, ENUMS.depositMethod, 'balance_method');
    balanceReferenceNo = referenceNo(body.balance_reference_no, balanceMethod, 'balance_reference_no');
  } else if (
    (body.balance_method !== undefined && body.balance_method !== null && body.balance_method !== '') ||
    (body.balance_reference_no !== undefined && body.balance_reference_no !== null && body.balance_reference_no !== '')
  ) {
    throw new AppError(422, 'balance_method/balance_reference_no must not be supplied when writing off a balance');
  }

  const affectedRows = await depositsDb.settleBalance(pool, id, { uncoveredStatus, balanceMethod, balanceReferenceNo });
  if (affectedRows === 0) {
    throw new AppError(409, `This balance is already ${existing.uncovered_status}`);
  }

  return depositsDb.getById(pool, id);
}

export default { list, summary, getById, suggestion, resolve, settleBalance };
