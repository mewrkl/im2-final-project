import { SETTLEMENT_STATE_COLUMN } from './rentalPredicates.js';

// Executor-first (ADR-0005): pool for reads, connection for anything inside a
// transaction. `create` writes inside the checkout transaction; list/getById/
// count run on the pool.
//
// Resolution used to be a lone guarded UPDATE on the pool. It is now a
// transaction (services/deposits.service.js): the shortfall it stores is
// computed from the rental's charges, so reading those charges and writing the
// snapshot must be one atomic step against a concurrent assessment. The
// `WHERE status = 'Held'` guard alone could not do that — it serializes two
// resolutions, but an INSERT into Damage_Assessments is invisible to it.

/**
 * Deposit queue rows, joined to Rentals + Customers. `status` is `'Held'`
 * (default queue view), an enum value (filter), or `null` (all statuses).
 * The Held view is sorted oldest-first (`created_at ASC` — longest-held
 * liability first, a work queue); every other view is `resolved_at DESC`.
 */
// Shared WHERE builder — list() and count() must never drift. `uncovered`
// filters on Deposits.uncovered_status and composes with `status` (both
// conditions AND together) rather than replacing it — a caller can ask for,
// say, every Forfeited deposit that still has an Outstanding balance.
function buildFilter({ status, uncovered } = {}) {
  const conditions = [];
  const params = [];

  if (status) {
    conditions.push('d.status = ?');
    params.push(status);
  }

  if (uncovered) {
    conditions.push('d.uncovered_status = ?');
    params.push(uncovered);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { where, params };
}

/**
 * `{ limit, offset }` is optional — omitted returns every matching row
 * unchanged; when provided, `LIMIT ? OFFSET ?` is appended (Workstream C
 * pagination).
 */
export async function list(executor, { status, uncovered } = {}, { limit, offset } = {}) {
  const { where, params } = buildFilter({ status, uncovered });
  const allParams = [...params];
  const orderBy = status === 'Held' ? 'd.created_at ASC' : 'd.resolved_at DESC';

  let sql = `SELECT d.deposit_id, d.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            r.status AS rental_status, ${SETTLEMENT_STATE_COLUMN}, d.amount, d.status, d.refund_amount,
            d.collection_method, d.reference_no, d.refund_method, d.refund_reference_no,
            d.resolved_at, d.uncovered_amount, d.uncovered_status, d.balance_method, d.balance_reference_no, d.created_at
       FROM Deposits d
       JOIN Rentals r ON r.rental_id = d.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
       ${where}
      ORDER BY ${orderBy}`;
  if (limit !== undefined) {
    sql += ' LIMIT ? OFFSET ?';
    allParams.push(limit, offset);
  }

  const [rows] = await executor.query(sql, allParams);
  return rows;
}

/** Total matching-row count for the same filter `list` uses — same WHERE, built once. */
export async function count(executor, { status, uncovered } = {}) {
  const { where, params } = buildFilter({ status, uncovered });
  const [rows] = await executor.query(
    `SELECT COUNT(*) AS total
       FROM Deposits d
       JOIN Rentals r ON r.rental_id = d.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
       ${where}`,
    params
  );
  return rows[0].total;
}

/**
 * Full deposit row + rental context (dates, current rental status) + notes.
 * Returns undefined when no such deposit exists.
 */
export async function getById(executor, id) {
  const [rows] = await executor.query(
    `SELECT d.deposit_id, d.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            r.status AS rental_status, ${SETTLEMENT_STATE_COLUMN}, d.amount, d.status, d.refund_amount,
            d.collection_method, d.reference_no, d.refund_method, d.refund_reference_no,
            d.resolved_at, d.uncovered_amount, d.uncovered_status, d.balance_method, d.balance_reference_no,
            d.created_at, d.notes,
            r.rental_date, r.expected_return_date, r.actual_return_date
       FROM Deposits d
       JOIN Rentals r ON r.rental_id = d.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
      WHERE d.deposit_id = ?`,
    [id]
  );
  return rows[0];
}

/**
 * X-locks the deposit row (resolution step 1). Deliberately single-table: a
 * JOIN to Rentals would drag that row into the same lock, and the return flow
 * (Rentals -> Rental_Items) plus the damage flow (Rental_Items -> Deposits)
 * would then close a deadlock cycle against it. Lock Deposits only; read the
 * rental's status with a plain, non-locking SELECT afterwards.
 * Returns undefined when no such deposit exists.
 */
export async function lockById(executor, id) {
  const [rows] = await executor.query(
    'SELECT deposit_id, rental_id, amount, status FROM Deposits WHERE deposit_id = ? FOR UPDATE',
    [id]
  );
  return rows[0];
}

/**
 * X-locks the rental's deposit, by rental_id (1:1 — uq_deposit_rental). Used
 * by the damage module to refuse an assessment once settlement has closed: the
 * shortfall is snapshotted at resolution, so a charge filed afterwards would
 * silently make that snapshot a lie.
 *
 * The lock — not the status read — is what makes that guard hold. A plain
 * SELECT here left the two critical sections mutually invisible: an assessment
 * and a resolution running at the same instant both succeeded, and the charge
 * landed after the snapshot had already been computed, so the balance owed was
 * recorded as NULL and the money simply vanished. Locking the same row both
 * flows contend on serializes them. Callers must already hold the line's lock
 * (Rental_Items -> Deposits ordering).
 * Returns undefined when no such rental.
 */
export async function lockByRentalId(executor, rentalId) {
  const [rows] = await executor.query(
    'SELECT deposit_id, status, resolved_at FROM Deposits WHERE rental_id = ? FOR UPDATE',
    [rentalId]
  );
  return rows[0];
}

// One definition of what a deposit is answerable for, shared by getSuggestion
// and computeUncovered so the on-screen suggestion and the stored shortfall can
// never drift apart. `lp` only joins a penalty still claimable against the
// deposit (Pending, or Resolved via Deposit Deduction) — a Waived or
// separately-paid penalty must not reduce the refund twice.
//
// These two constants are the only interpolation into SQL in this file. They
// are module-level literals, never user input, and every value in the queries
// below is still bound with `?`.
const CHARGES_FROM = `
  FROM Deposits d
  LEFT JOIN Late_Penalties lp
         ON lp.rental_id = d.rental_id
        AND (lp.status = 'Pending' OR (lp.status = 'Resolved' AND lp.resolution_method = 'Deposit Deduction'))
  LEFT JOIN (
         SELECT ri.rental_id, SUM(da.charge_to_customer) AS total_damage
           FROM Damage_Assessments da
           JOIN Rental_Items ri ON ri.rental_item_id = da.rental_item_id
          -- A voided assessment is superseded, not merely annotated: its
          -- charge must leave the refund arithmetic entirely (ADR-0031).
          -- Because getSuggestion and computeUncovered both read this one
          -- fragment, this single predicate keeps the figure staff see and
          -- the shortfall actually stored from ever disagreeing.
          WHERE da.status = 'Active'
          GROUP BY ri.rental_id
       ) dmg ON dmg.rental_id = d.rental_id
`;

// Everything the customer owes: the claimable penalty plus every damage charge.
const CHARGES_TOTAL = '(COALESCE(lp.penalty_amount, 0.00) + COALESCE(dmg.total_damage, 0.00))';

/**
 * A7 refund suggestion — what staff see before choosing. `uncovered` here is
 * the shortfall *if* they deduct the full amount suggested; the figure actually
 * stored at resolution comes from computeUncovered, which follows the refund
 * they really chose. All arithmetic is DECIMAL, computed in SQL — never JS
 * floats. Returns undefined when no such deposit exists.
 */
export async function getSuggestion(executor, depositId) {
  const [rows] = await executor.query(
    `SELECT d.amount AS deposit_amount,
            COALESCE(lp.penalty_amount, 0.00) AS penalty_due,
            COALESCE(dmg.total_damage, 0.00) AS damage_charges,
            GREATEST(d.amount - ${CHARGES_TOTAL}, 0) AS suggested_refund,
            GREATEST(${CHARGES_TOTAL} - d.amount, 0) AS uncovered
       ${CHARGES_FROM}
      WHERE d.deposit_id = ?`,
    [depositId]
  );
  return rows[0];
}

/**
 * The shortfall implied by the settlement staff actually recorded:
 * charges - (deposit kept back), floored at 0. Keyed off the real
 * `refundAmount` rather than the suggestion, so a goodwill partial refund on a
 * rental with charges correctly *raises* what the customer still owes instead
 * of quietly vanishing.
 *
 * CAST(? AS DECIMAL(10,2)) is load-bearing: mysql2 sends a JS number as a
 * DOUBLE, and DECIMAL - DOUBLE yields DOUBLE — float contamination in a money
 * column.
 *
 * Returns the DECIMAL as a string, or null when nothing is owed. NULLIF (not a
 * caller-side zero test) is what guarantees that: chk_deposit_uncovered admits
 * only NULL or > 0, so a returned '0.00' would be a live grenade — truthy, and
 * fatal to the CHECK on the commonest path of all, an ordinary clean return.
 * `?? null` closes the same hole for a missing deposit, where the optional
 * chain would otherwise yield undefined.
 */
export async function computeUncovered(executor, depositId, refundAmount) {
  const [rows] = await executor.query(
    `SELECT NULLIF(GREATEST(${CHARGES_TOTAL} - (d.amount - CAST(? AS DECIMAL(10,2))), 0), 0) AS uncovered
       ${CHARGES_FROM}
      WHERE d.deposit_id = ?`,
    [refundAmount, depositId]
  );
  return rows[0]?.uncovered ?? null;
}

/**
 * Per-status counts + money sums for the summary/overview view. GROUP BY on
 * the same table buildFilter targets: count()'s Rentals/Customers inner
 * joins ride NOT-NULL FKs, so they can't change cardinality — each status's
 * `count` here equals count(executor, { status }) exactly, which is the
 * total the filtered table shows. All money math is done in SQL (COALESCE
 * over SUM, never JS) so mysql2 hands back DECIMAL strings; a status with no
 * rows sums to NULL, coalesced to '0.00' here rather than left for the
 * service to special-case. Absent statuses are zero-filled by the service
 * (enum order, ADR-0004).
 *
 * Deliberately NO uncovered_* column: balance-owed/settlement presentation
 * was relocated off this page onto the dashboard (see the service's summary()
 * doc comment) — this query must never grow one back.
 */
export async function summaryByStatus(executor) {
  const [rows] = await executor.query(
    `SELECT d.status,
            COUNT(*) AS count,
            COALESCE(SUM(d.amount), 0.00) AS amount_total,
            COALESCE(SUM(d.refund_amount), 0.00) AS refund_total,
            COALESCE(SUM(d.amount - COALESCE(d.refund_amount, 0)), 0.00) AS retained_total
       FROM Deposits d
      GROUP BY d.status`
  );
  return rows;
}

/**
 * Deposit count by collection method, for the summary view's second chart.
 * Single-table, no join needed — collection_method lives on Deposits itself.
 */
export async function countByCollectionMethod(executor) {
  const [rows] = await executor.query(
    `SELECT d.collection_method AS method, COUNT(*) AS count
       FROM Deposits d
      GROUP BY d.collection_method`
  );
  return rows;
}

/**
 * Guarded UPDATE: resolves a Held deposit to one of Full Refund /
 * Partial Refund / Forfeited. The `WHERE status = 'Held'` clause is the only
 * concurrency control needed — a double-resolution race leaves the loser's
 * UPDATE matching zero rows. `resolved_at = NOW()` in SQL (ADR-0006).
 *
 * Writes ONLY the refund pair (`refund_method`/`refund_reference_no`) —
 * `collection_method`/`reference_no` are never named here, so whatever
 * checkout wrote for the collection side survives a resolution byte-for-byte
 * (ADR-0020).
 *
 * `uncoveredAmount` is the shortfall snapshot (ADR-0007) — the service passes
 * null when charges did not exceed the deposit, and the paired
 * chk_deposit_uncovered_pair keeps amount and status NULL together.
 * Returns `affectedRows` (0 means already resolved, or missing).
 */
export async function resolve(executor, id, { status, refundAmount, refundMethod, refundReferenceNo, notes, uncoveredAmount }) {
  const [result] = await executor.query(
    `UPDATE Deposits
        SET status = ?, refund_amount = ?, refund_method = ?, refund_reference_no = ?, notes = ?, resolved_at = NOW(),
            uncovered_amount = ?, uncovered_status = ?
      WHERE deposit_id = ? AND status = 'Held'`,
    // Loose == on purpose: belt and braces against undefined as well as null,
    // so a caller that skips computeUncovered entirely still writes a legal
    // NULL/NULL pair rather than tripping chk_deposit_uncovered_pair.
    [
      status,
      refundAmount,
      refundMethod ?? null,
      refundReferenceNo ?? null,
      notes,
      uncoveredAmount ?? null,
      uncoveredAmount == null ? null : 'Outstanding',
      id,
    ]
  );
  return result.affectedRows;
}

/**
 * Guarded UPDATE closing out a shortfall the customer owed: Outstanding ->
 * Paid (they settled) or Written Off (the shop gave up). Same pattern as
 * `resolve` above and penalties' resolve — the `WHERE uncovered_status =
 * 'Outstanding'` clause IS the concurrency control, so a double-settle race
 * leaves the loser matching zero rows. Deliberately cannot touch
 * `uncovered_amount`: the snapshot of what was owed is a financial record and
 * stays as written (ADR-0007).
 * Returns `affectedRows` (0 means already settled, no shortfall, or missing).
 */
export async function settleBalance(executor, id, { uncoveredStatus, balanceMethod, balanceReferenceNo }) {
  const [result] = await executor.query(
    `UPDATE Deposits
        SET uncovered_status = ?, balance_method = ?, balance_reference_no = ?
      WHERE deposit_id = ? AND uncovered_status = 'Outstanding'`,
    [uncoveredStatus, balanceMethod ?? null, balanceReferenceNo ?? null, id]
  );
  return result.affectedRows;
}

/**
 * Checkout step 7 (structure.md §2 / D7): inserts the 1:1 Deposits row,
 * status defaulting to 'Held'. Two shapes, both parameterized:
 *  - override present (tested by `!== null`, never truthiness — an override
 *    of exactly 0 must win, not fall through to the computed sum): a plain
 *    INSERT with the given amount.
 *  - no override: amount = SUM of the (already row-locked) units'
 *    deposit_amount, computed in SQL — the rows are still X-locked from
 *    lockByIds, so the sum is exactly the values just checked.
 * Returns insertId.
 */
export async function create(executor, { rentalId, collectionMethod, referenceNo, depositOverride, inventoryIds }) {
  if (depositOverride !== null && depositOverride !== undefined) {
    const [result] = await executor.query(
      `INSERT INTO Deposits (rental_id, amount, collection_method, reference_no) VALUES (?, ?, ?, ?)`,
      [rentalId, depositOverride, collectionMethod, referenceNo ?? null]
    );
    return result.insertId;
  }

  // ADR-0013: derive the deposit from each unit's replacement_cost x its
  // resolved percentage (category rate, else the house rate), ROUNDed PER UNIT
  // then summed — Sigma ROUND(x), never ROUND(Sigma x), matching the per-unit
  // figures the client preview displays and inventory.js's DERIVED_DEPOSIT.
  // The Inventory rows are already X-locked from lockByIds; this SELECT does
  // NOT re-lock them, and the category/Settings join is a plain (non-FOR-UPDATE)
  // read, so it never locks the shared config rows or serializes checkouts.
  const placeholders = inventoryIds.map(() => '?').join(', ');
  const [result] = await executor.query(
    `INSERT INTO Deposits (rental_id, amount, collection_method, reference_no)
     SELECT ?,
            COALESCE(SUM(ROUND(i.replacement_cost *
                    COALESCE(c.deposit_percentage, s.deposit_percentage) / 100, 2)), 0),
            ?, ?
       FROM Inventory i
       JOIN Equipment_Categories c ON c.category_id = i.category_id
       CROSS JOIN Settings s
      WHERE i.inventory_id IN (${placeholders})`,
    [rentalId, collectionMethod, referenceNo ?? null, ...inventoryIds]
  );
  return result.insertId;
}

export default {
  create,
  list,
  count,
  summaryByStatus,
  countByCollectionMethod,
  getById,
  lockById,
  lockByRentalId,
  getSuggestion,
  computeUncovered,
  resolve,
  settleBalance,
};
