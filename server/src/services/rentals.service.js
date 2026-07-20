import pool from '../db/pool.js';
import * as rentalsDb from '../db/rentals.js';
import * as inventoryDb from '../db/inventory.js';
import * as customersDb from '../db/customers.js';
import * as depositsDb from '../db/deposits.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { enumOf, positiveInt } from '../shared/validate.js';
import { parsePagination } from '../shared/pagination.js';

// Bounded retry ceiling for the checkout transaction (consult finding #3):
// each attempt is a fresh getConnection -> transaction cycle. Only
// ER_LOCK_DEADLOCK (1213) / ER_LOCK_WAIT_TIMEOUT (1205) are retried —
// AppErrors (validation/business rejections) are never retried.
const CHECKOUT_MAX_ATTEMPTS = 3;
const RETRYABLE_ERRNOS = new Set([1213, 1205]);

// Same bounded-retry ceiling for the return transaction (F9, mirrors the
// checkout template above verbatim — kept as its own constant rather than
// reusing CHECKOUT_MAX_ATTEMPTS so each flow's ceiling can move independently).
//
// This ceiling is for ordinary transient contention only. It never rescued
// the markOverdue lock-order deadlock (ADR-0014): that collision recurred for
// as long as a concurrent flip was running, so all three attempts lost in a
// row and surfaced a 500. That is fixed at the cause, not here — markOverdue
// now updates by primary key so both statements take their locks in the same
// order (db/rentals.js). Retry was never the answer and still isn't.
const RETURN_MAX_ATTEMPTS = 3;

// Read-only module — every read below runs on the pool. markOverdue is
// always called immediately before the SELECT of every consumer that
// displays rental status (ADR-0009 — including the customer/unit history
// reads in the customers and inventory services). No transactions here.

/**
 * `status`/`customer`/`settlement` arrive from the controller as raw
 * (possibly undefined) query-string values; validated here. `search`
 * (already trimmed) prefix-matches customer name or the rental #.
 * `settlement` filters closed rentals by their deposit's settlement state
 * (db/rentals.js SETTLEMENT_CONDITIONS); combining it with `status` is
 * rejected — the pairs are contradictory (`status=Active&settlement=
 * completed` can match nothing) or redundant, so there is no valid use.
 * Returns the paginated `{ rows, total, page, pageSize }` shape.
 */
export async function list({ status, customer, search, settlement, condition, page, pageSize } = {}) {
  const validatedStatus = status !== undefined ? enumOf(status, ENUMS.rentalStatus, 'status') : undefined;
  const validatedSettlement =
    settlement !== undefined ? enumOf(settlement, ENUMS.rentalSettlement, 'settlement') : undefined;
  if (validatedStatus && validatedSettlement) {
    throw new AppError(400, 'status and settlement cannot be combined');
  }
  // Return condition (Good/Damaged/Lost) is a separate, third facet — it AND-
  // combines with a status OR settlement pick rather than excluding them.
  const returnCondition = condition !== undefined ? enumOf(condition, ENUMS.returnCondition, 'condition') : undefined;
  const customerId = customer !== undefined ? positiveInt(customer, 'customer') : undefined;
  const pagination = parsePagination({ page, pageSize });

  await rentalsDb.markOverdue(pool);
  const filters = { status: validatedStatus, customerId, search, settlement: validatedSettlement, returnCondition };
  const rows = await rentalsDb.list(pool, filters, { limit: pagination.limit, offset: pagination.offset });
  const total = await rentalsDb.count(pool, filters);
  return { rows, total, page: pagination.page, pageSize: pagination.pageSize };
}

/**
 * The dedicated overdue queue, paginated the same way as `list`. `search`
 * (already trimmed) prefix-matches customer name or the rental #, same as
 * `list` — every status view filters identically. `count` reuses the
 * shared `status: 'Overdue'` + `search` filter, which matches this view's
 * WHERE clause exactly.
 */
export async function overdue({ page, pageSize, search } = {}) {
  const pagination = parsePagination({ page, pageSize });
  await rentalsDb.markOverdue(pool);
  const rows = await rentalsDb.listOverdue(pool, { limit: pagination.limit, offset: pagination.offset, search });
  const total = await rentalsDb.count(pool, { status: 'Overdue', search });
  return { rows, total, page: pagination.page, pageSize: pagination.pageSize };
}

/**
 * The summary/overview payload for the Rentals page's Overview state (and
 * the tab counts every table view shows). Flips first (ADR-0009 — the
 * Overdue card must count exactly what the Overdue table would show), then
 * aggregates. Settlement counts reuse count(pool, { settlement }) —
 * byte-identical to the filtered tables' totals — while the money figures
 * come from one settlementTotals query. The three slices are DISJOINT
 * (ADR-0033 — `unsettled` means the deposit is still Held, nothing more), so
 * Active + Overdue + unsettled + balance_owed + completed = all rentals and
 * every slice here is safe to sum. by_status
 * zero-fills from ENUMS.rentalStatus in enum order; every query separately
 * awaited (ADR-0010); money stays DECIMAL strings.
 */
export async function summary() {
  await rentalsDb.markOverdue(pool);

  const statusRows = await rentalsDb.summaryByStatus(pool);
  const unsettledCount = await rentalsDb.count(pool, { settlement: 'unsettled' });
  const balanceOwedCount = await rentalsDb.count(pool, { settlement: 'balance_owed' });
  const completedCount = await rentalsDb.count(pool, { settlement: 'completed' });
  const totals = await rentalsDb.settlementTotals(pool);
  const maxDays = await rentalsDb.maxDaysOverdue(pool);
  const completedMonth = await rentalsDb.completedThisMonth(pool);

  const byStatus = new Map(statusRows.map((row) => [row.status, row]));
  return {
    by_status: ENUMS.rentalStatus.map((status) => {
      const row = byStatus.get(status);
      return { status, count: row?.count ?? 0, total_amount: row?.total_amount ?? '0.00' };
    }),
    settlement: [
      { key: 'unsettled', count: unsettledCount, held_total: totals.held_total },
      { key: 'balance_owed', count: balanceOwedCount, outstanding_total: totals.outstanding_total },
      { key: 'completed', count: completedCount, this_month: completedMonth },
    ],
    max_days_overdue: maxDays,
  };
}

export async function getById(id) {
  await rentalsDb.markOverdue(pool);

  const header = await rentalsDb.getById(pool, id);
  if (!header) {
    throw new AppError(404, 'Rental not found');
  }

  const items = await rentalsDb.listItems(pool, id);
  const deposit = await rentalsDb.getDeposit(pool, id);
  const penalty = await rentalsDb.getPenalty(pool, id);

  return { ...header, items, deposit: deposit ?? null, penalty: penalty ?? null };
}

// listForCustomer/listForInventory are NOT re-exported here — the live paths
// (customers.service.listRentals, inventory.service.history) call
// db/rentals.js's listForCustomer/listForInventory directly (see those
// files), since each already owns its own 404 guard before the flip + read.

/**
 * Checkout — the one transaction the system exists for (structure.md §2,
 * ADR-0005). `sessionUser` is the trusted req.session.user
 * payload (never the request body) so staff_id can't be spoofed.
 *
 * Date-range precheck runs on the pool, BEFORE the transaction opens
 * (ADR-0006 — no JS date math): rejects past dates and far-future dates
 * whose DATEDIFF x daily_rate could overflow DECIMAL(10,2) (errno 1264,
 * backstopped below anyway).
 *
 * The transaction body is the ADR-0005 template verbatim, wrapped in a
 * bounded retry: every statement goes through a db function receiving
 * `conn` — the pool never appears between beginTransaction and commit.
 * markOverdue is deliberately never called here (ADR-0009 — pool-only).
 */
export async function checkout(sessionUser, payload) {
  const { customer_id, items, expected_return_date, deposit_method, deposit_override, reference_no, notes } = payload;

  const [[dateCheck]] = await pool.query(
    `SELECT (? >= CURDATE() AND ? <= DATE_ADD(CURDATE(), INTERVAL 1 YEAR)) AS ok`,
    [expected_return_date, expected_return_date]
  );
  if (!dateCheck.ok) {
    throw new AppError(400, 'expected_return_date must be between today and one year from today');
  }

  // Sort ascending app-side (consult finding #3) — InnoDB's PK scan locks in
  // ascending index order, so every concurrent checkout acquires unit locks
  // in the same global order regardless of request arrival order.
  const ids = [...new Set(items.map((item) => item.inventory_id))].sort((a, b) => a - b);

  for (let attempt = 1; attempt <= CHECKOUT_MAX_ATTEMPTS; attempt += 1) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const lockedRows = await inventoryDb.lockByIds(conn, ids);
      const lockedById = new Map(lockedRows.map((row) => [row.inventory_id, row]));

      const missingIds = ids.filter((id) => !lockedById.has(id));
      if (missingIds.length > 0) {
        throw new AppError(404, `Unit(s) not found: ${missingIds.join(', ')}`);
      }

      const unavailable = lockedRows.filter((row) => row.availability !== 'Available');
      if (unavailable.length > 0) {
        throw new AppError(
          409,
          `Unit(s) not Available: ${unavailable.map((row) => row.serial_number).join(', ')}`
        );
      }

      const customer = await customersDb.getById(conn, customer_id);
      if (!customer || !customer.is_active) {
        throw new AppError(422, 'Customer is missing or inactive');
      }

      const rentalId = await rentalsDb.create(conn, {
        customer_id,
        staff_id: sessionUser.staff_id,
        expected_return_date,
        notes: notes ?? null,
      });

      for (const item of items) {
        await rentalsDb.insertItem(conn, {
          rentalId,
          inventoryId: item.inventory_id,
          checkoutCondition: item.checkout_condition ?? null,
        });
      }

      await rentalsDb.setTotal(conn, rentalId);

      const depositId = await depositsDb.create(conn, {
        rentalId,
        collectionMethod: deposit_method,
        referenceNo: reference_no ?? null,
        // Presence-tested, never truthiness — an override of exactly 0 must
        // win over the computed sum (consult finding #6).
        depositOverride: deposit_override ?? null,
        inventoryIds: ids,
      });

      const affectedRows = await inventoryDb.markRentedOut(conn, ids);
      if (affectedRows !== ids.length) {
        throw new Error('Checkout failed to flip every unit to Rented Out');
      }

      const rentalSnapshot = await rentalsDb.getCheckoutResult(conn, rentalId);
      const deposit = await rentalsDb.getDeposit(conn, rentalId);

      await conn.commit();

      return {
        rental_id: rentalSnapshot.rental_id,
        status: rentalSnapshot.status,
        total_amount: rentalSnapshot.total_amount,
        deposit_id: deposit.deposit_id,
        deposit_amount: deposit.amount,
      };
    } catch (err) {
      await conn.rollback();

      if (err instanceof AppError) {
        throw err;
      }
      if (RETRYABLE_ERRNOS.has(err.errno) && attempt < CHECKOUT_MAX_ATTEMPTS) {
        continue;
      }
      // errno 3819 (CHECK constraint violated) — midnight TOCTOU backstop:
      // the CURDATE precheck passed on day D but rental_date stamped D+1.
      // errno 1264 (DECIMAL out of range) — backstop behind the 1-year cap.
      if (err.errno === 3819 || err.errno === 1264) {
        throw new AppError(400, 'expected_return_date is invalid for this rental');
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  // Unreachable: the loop above always either returns or throws.
  throw new Error('Checkout exhausted retry attempts without resolving');
}

/**
 * Return — F9 (structure.md §3.1, the densest business-rule cluster in the
 * project: shared timestamp, availability mapping, automatic late penalty).
 * `items` is `[{ rental_item_id, return_condition }]`, already shape- and
 * enum-validated by the controller. Coverage (exact set-equality against
 * this rental's lines, D6 — no partial returns) is checked here, inside the
 * transaction, against the FOR-UPDATE-locked line set — never against a
 * pool pre-read (consult finding #9).
 *
 * Mirrors the checkout transaction/retry template verbatim: every statement
 * between beginTransaction and commit goes through an executor-first db
 * function receiving `conn` — the pool never appears inside the
 * transaction. markOverdue is deliberately never called here (ADR-0009 —
 * pool-only) — the status gate is evaluated on the locked row
 * itself, and the penalty's day count is date-based (DATEDIFF), not
 * status-based, so the lazy flip is unnecessary on this path.
 */
export async function returnRental(rentalId, items) {
  for (let attempt = 1; attempt <= RETURN_MAX_ATTEMPTS; attempt += 1) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const header = await rentalsDb.loadForReturn(conn, rentalId);
      if (!header) {
        throw new AppError(404, 'Rental not found');
      }

      // Gate evaluated on the locked row (consult finding #9): an
      // already-returned row (actual_return_date set) is "already returned".
      // The allowlist stays explicit rather than `!== 'Returned'` so any
      // future non-out status added to the enum fails closed here.
      const isOut = ['Active', 'Overdue'].includes(header.status) && header.actual_return_date === null;
      if (!isOut) {
        throw new AppError(409, 'Rental is not currently out (already returned, or never checked out)');
      }

      // The header X-lock fences the lines — no separate line locks needed.
      const lines = await rentalsDb.listItems(conn, rentalId);
      const lineIds = new Set(lines.map((line) => line.rental_item_id));
      const bodyIds = new Set(items.map((item) => item.rental_item_id));

      const missingIds = [...lineIds].filter((id) => !bodyIds.has(id));
      const unknownIds = [...bodyIds].filter((id) => !lineIds.has(id));
      if (missingIds.length > 0 || unknownIds.length > 0) {
        const parts = [];
        if (missingIds.length > 0) parts.push(`missing line(s): ${missingIds.join(', ')}`);
        if (unknownIds.length > 0) parts.push(`unknown line(s): ${unknownIds.join(', ')}`);
        throw new AppError(400, `items must cover exactly this rental's lines — ${parts.join('; ')}`);
      }

      await rentalsDb.markReturned(conn, rentalId);

      // Stamp every line with the header's persisted timestamp (consult
      // BLOCKER #1) — one UPDATE per line, no second NOW().
      const inventoryIdByLine = new Map(lines.map((line) => [line.rental_item_id, line.inventory_id]));
      const lostInventoryIds = [];
      for (const item of items) {
        await rentalsDb.stampLineReturn(conn, item.rental_item_id, item.return_condition);
        if (item.return_condition === 'Lost') {
          lostInventoryIds.push(inventoryIdByLine.get(item.rental_item_id));
        }
      }

      // Ascending inventory_id order (consult BLOCKER #2) — checkout locks
      // Inventory ascending, so a return touching the same units in any
      // other order creates a real deadlock cycle against a concurrent
      // checkout of them.
      const allInventoryIdsAsc = [...inventoryIdByLine.values()].sort((a, b) => a - b);
      lostInventoryIds.sort((a, b) => a - b);

      const affectedRows = await inventoryDb.markReturnedUnits(conn, allInventoryIdsAsc, lostInventoryIds);
      if (affectedRows !== lines.length) {
        throw new Error('Return failed to flip every unit availability');
      }

      // Conditional INSERT...SELECT — zero rows on an on-time/same-day
      // return, by construction (consult finding #3).
      await rentalsDb.insertLatePenalty(conn, rentalId);

      // Read back inside the txn, before commit (mirrors checkout).
      const returnedHeader = await rentalsDb.loadForReturn(conn, rentalId);
      const penalty = await rentalsDb.getPenalty(conn, rentalId);

      await conn.commit();

      return {
        rental_id: returnedHeader.rental_id,
        status: returnedHeader.status,
        actual_return_date: returnedHeader.actual_return_date,
        penalty: penalty ?? null,
      };
    } catch (err) {
      await conn.rollback();

      if (err instanceof AppError) {
        throw err;
      }
      if (RETRYABLE_ERRNOS.has(err.errno) && attempt < RETURN_MAX_ATTEMPTS) {
        continue;
      }
      // errno 1062 (uq_penalty_rental) — unreachable behind the in-txn gate
      // above, but cheap insurance against a double-submit racing it
      // (consult finding #9).
      if (err.errno === 1062) {
        throw new AppError(409, 'Rental was already returned');
      }
      // errno 3105 (writing the generated penalty_amount column) is
      // deliberately left as a generic 500 — a builder bug, not a runtime
      // case; mapping it would hide the defect.
      throw err;
    } finally {
      conn.release();
    }
  }

  // Unreachable: the loop above always either returns or throws.
  throw new Error('Return exhausted retry attempts without resolving');
}

export default { list, overdue, getById, checkout, returnRental };
